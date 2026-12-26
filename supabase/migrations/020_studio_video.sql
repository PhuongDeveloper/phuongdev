BEGIN;

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_purpose_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_purpose_check
  CHECK (purpose IN ('recharge', 'order', 'studio_subscription'));

CREATE TABLE public.studio_plans (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  duration INTERVAL,
  sort_order INTEGER NOT NULL
);
INSERT INTO public.studio_plans VALUES
  ('week', '1 tuần', 69000, '7 days', 1),
  ('month', '1 tháng', 199000, '1 month', 2),
  ('year', '1 năm', 499000, '1 year', 3),
  ('lifetime', 'Vĩnh viễn', 699000, NULL, 4);

CREATE TABLE public.studio_payments (
  transaction_id UUID PRIMARY KEY REFERENCES public.transactions ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES public.studio_plans,
  bank_id TEXT NOT NULL,
  bank_account TEXT NOT NULL,
  bank_name TEXT NOT NULL
);

CREATE TABLE public.studio_memberships (
  user_id UUID PRIMARY KEY REFERENCES public.user_profiles ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES public.studio_plans,
  expires_at TIMESTAMPTZ
);

CREATE TABLE public.studio_exports (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.user_profiles ON DELETE CASCADE,
  uses_free BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX studio_exports_user_idx ON public.studio_exports (user_id) WHERE uses_free;

CREATE TABLE public.studio_snapshots (
  token TEXT PRIMARY KEY CHECK (token ~ '^[a-f0-9]{64}$'),
  export_id UUID NOT NULL UNIQUE REFERENCES public.studio_exports ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.user_profiles ON DELETE CASCADE,
  project_id UUID NOT NULL,
  bundle JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours')
);
CREATE INDEX studio_snapshots_project_idx ON public.studio_snapshots (user_id, project_id);

CREATE TABLE public.studio_auth_attempts (
  scope TEXT NOT NULL CHECK (scope IN ('register', 'login')),
  client_key TEXT NOT NULL CHECK (length(client_key) = 64),
  window_start TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (scope, client_key, window_start)
);
CREATE INDEX studio_auth_attempts_window_idx ON public.studio_auth_attempts (window_start);

ALTER TABLE public.studio_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_auth_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_plans, public.studio_payments, public.studio_memberships, public.studio_exports,
  public.studio_snapshots, public.studio_auth_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.studio_plans, public.studio_payments, public.studio_memberships, public.studio_exports,
  public.studio_snapshots, public.studio_auth_attempts TO service_role;

CREATE FUNCTION public.studio_limit_auth(p_scope TEXT, p_key TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_window TIMESTAMPTZ;
  v_count INTEGER;
  v_limit INTEGER;
BEGIN
  IF p_scope = 'register' THEN
    v_window := date_trunc('hour', NOW());
    v_limit := 5;
  ELSIF p_scope = 'login' THEN
    v_window := date_bin(INTERVAL '15 minutes', NOW(), TIMESTAMPTZ '2000-01-01');
    v_limit := 20;
  ELSE
    RETURN FALSE;
  END IF;
  DELETE FROM studio_auth_attempts WHERE window_start < NOW() - INTERVAL '1 day';
  INSERT INTO studio_auth_attempts AS a (scope, client_key, window_start, attempts)
  VALUES (p_scope, p_key, v_window, 1)
  ON CONFLICT (scope, client_key, window_start) DO UPDATE
    SET attempts = a.attempts + 1 WHERE a.attempts < v_limit
  RETURNING attempts INTO v_count;
  RETURN v_count IS NOT NULL;
END;
$$;

CREATE FUNCTION public.studio_access(p_user UUID) RETURNS JSONB
LANGUAGE SQL STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'freeRemaining', GREATEST(0, 3 - (
      SELECT count(*) FROM studio_exports
      WHERE user_id = p_user AND uses_free
        AND (completed_at IS NOT NULL OR created_at > NOW() - INTERVAL '24 hours')
    )),
    'subscription', (
      SELECT jsonb_build_object('plan', plan_id, 'expiresAt', expires_at)
      FROM studio_memberships
      WHERE user_id = p_user AND (expires_at IS NULL OR expires_at > NOW())
    )
  );
$$;

CREATE FUNCTION public.studio_start_export(
  p_user UUID, p_id UUID, p_token TEXT DEFAULT NULL, p_project UUID DEFAULT NULL,
  p_bundle JSONB DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_access JSONB;
  v_free BOOLEAN;
  v_existing studio_exports%ROWTYPE;
  v_snapshot studio_snapshots%ROWTYPE;
BEGIN
  PERFORM 1 FROM user_profiles WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE); END IF;
  v_access := studio_access(p_user);
  SELECT * INTO v_existing FROM studio_exports WHERE id = p_id;
  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user THEN
      RETURN jsonb_build_object('success', FALSE, 'conflict', TRUE);
    END IF;
    IF p_bundle IS NULL AND v_existing.completed_at IS NULL THEN
      RETURN jsonb_build_object('success', TRUE, 'access', v_access);
    END IF;
    SELECT * INTO v_snapshot FROM studio_snapshots
    WHERE export_id = p_id AND project_id = p_project AND expires_at > NOW();
    IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'conflict', TRUE); END IF;
    RETURN jsonb_build_object('success', TRUE, 'access', v_access, 'token', v_snapshot.token, 'bundle', v_snapshot.bundle);
  END IF;
  v_free := v_access->'subscription' = 'null'::JSONB;
  IF v_free AND (v_access->>'freeRemaining')::INTEGER < 1 THEN
    RETURN jsonb_build_object('success', FALSE);
  END IF;

  INSERT INTO studio_exports (id, user_id, uses_free, completed_at)
  VALUES (p_id, p_user, v_free, CASE WHEN p_bundle IS NOT NULL THEN NOW() END);
  IF p_bundle IS NOT NULL THEN
    DELETE FROM studio_snapshots WHERE user_id = p_user AND expires_at <= NOW();
    INSERT INTO studio_snapshots (token, export_id, user_id, project_id, bundle)
    VALUES (p_token, p_id, p_user, p_project, p_bundle);
  END IF;
  RETURN jsonb_build_object('success', TRUE, 'access', studio_access(p_user), 'token', p_token, 'bundle', p_bundle);
END;
$$;

CREATE FUNCTION public.studio_create_payment(
  p_user UUID, p_plan TEXT, p_code TEXT, p_bank_id TEXT, p_bank_account TEXT, p_bank_name TEXT
) RETURNS UUID LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_plan studio_plans%ROWTYPE;
  v_id UUID;
BEGIN
  SELECT * INTO STRICT v_plan FROM studio_plans WHERE id = p_plan;
  PERFORM 1 FROM user_profiles WHERE id = p_user FOR UPDATE;
  IF EXISTS (SELECT 1 FROM studio_memberships WHERE user_id = p_user AND expires_at IS NULL) THEN
    RAISE EXCEPTION 'studio_lifetime_active';
  END IF;
  SELECT t.id INTO v_id FROM transactions t JOIN studio_payments s ON s.transaction_id = t.id
  WHERE t.user_id = p_user AND t.status = 'pending' AND t.expires_at > NOW() AND s.plan_id = p_plan
  ORDER BY t.created_at DESC LIMIT 1;
  IF FOUND THEN RETURN v_id; END IF;
  INSERT INTO transactions (user_id, amount, coin_amount, transaction_code, payment_method, purpose, expires_at)
  VALUES (p_user, v_plan.amount, 0, p_code, 'bank_qr', 'studio_subscription', NOW() + INTERVAL '15 minutes')
  RETURNING id INTO v_id;
  INSERT INTO studio_payments VALUES (v_id, p_plan, p_bank_id, p_bank_account, p_bank_name);
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.studio_match_payment(
  p_provider TEXT, p_provider_id TEXT, p_code TEXT, p_amount BIGINT, p_paid_at TIMESTAMPTZ,
  p_account TEXT, p_bank_ref TEXT, p_payload JSONB
) RETURNS TEXT LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_transaction transactions%ROWTYPE;
  v_payment studio_payments%ROWTYPE;
  v_plan studio_plans%ROWTYPE;
  v_membership studio_memberships%ROWTYPE;
  v_event payment_events%ROWTYPE;
  v_result TEXT;
  v_reason TEXT;
  v_expiry TIMESTAMPTZ;
BEGIN
  INSERT INTO payment_events (provider, provider_transaction_id, transaction_code, transfer_amount, raw_payload)
  VALUES (p_provider, p_provider_id, p_code, p_amount, p_payload)
  ON CONFLICT (provider, provider_transaction_id) DO NOTHING;
  SELECT * INTO v_event FROM payment_events
  WHERE provider = p_provider AND provider_transaction_id = p_provider_id FOR UPDATE;
  IF v_event.status IN ('matched', 'rejected', 'duplicate') THEN RETURN v_event.status; END IF;

  SELECT * INTO v_transaction FROM transactions
  WHERE transaction_code = p_code AND purpose = 'studio_subscription' FOR UPDATE;
  IF NOT FOUND THEN
    v_result := 'unmatched';
    v_reason := 'Không tìm thấy mã thanh toán Studio';
  ELSE
    SELECT * INTO STRICT v_payment FROM studio_payments WHERE transaction_id = v_transaction.id;
    IF p_amount IS DISTINCT FROM v_transaction.amount THEN
      v_result := 'rejected';
      v_reason := 'Sai số tiền';
    ELSIF p_provider = 'sepay' AND p_account IS DISTINCT FROM v_payment.bank_account THEN
      v_result := 'rejected';
      v_reason := 'Sai tài khoản nhận';
    ELSIF v_transaction.status = 'completed' THEN
      v_result := 'duplicate';
      v_reason := 'Gói Studio đã kích hoạt';
    ELSIF v_transaction.status NOT IN ('pending', 'expired')
      OR p_paid_at IS NULL OR p_paid_at < date_trunc('second', v_transaction.created_at)
      OR p_paid_at >= v_transaction.expires_at THEN
      v_result := 'rejected';
      v_reason := 'Thanh toán ngoài thời hạn của mã QR';
    ELSE
      PERFORM 1 FROM user_profiles WHERE id = v_transaction.user_id FOR UPDATE;
      SELECT * INTO STRICT v_plan FROM studio_plans WHERE id = v_payment.plan_id;
      SELECT * INTO v_membership FROM studio_memberships WHERE user_id = v_transaction.user_id;
      IF NOT FOUND OR v_membership.expires_at IS NOT NULL THEN
        v_expiry := (GREATEST(NOW(), v_membership.expires_at) AT TIME ZONE 'Asia/Ho_Chi_Minh'
          + v_plan.duration) AT TIME ZONE 'Asia/Ho_Chi_Minh';
        INSERT INTO studio_memberships VALUES (v_transaction.user_id, v_plan.id, v_expiry)
        ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, expires_at = EXCLUDED.expires_at;
      END IF;

      UPDATE transactions SET status = 'completed', completed_at = NOW(), bank_ref = p_bank_ref,
        provider_transaction_id = CASE WHEN p_provider = 'acb' THEN p_provider_id ELSE p_provider || ':' || p_provider_id END,
        sepay_data = p_payload WHERE id = v_transaction.id;
      v_result := 'matched';
    END IF;
  END IF;
  UPDATE payment_events SET status = v_result, reason = v_reason
  WHERE id = v_event.id;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.studio_access(UUID), public.studio_limit_auth(TEXT, TEXT),
  public.studio_start_export(UUID, UUID, TEXT, UUID, JSONB),
  public.studio_create_payment(UUID, TEXT, TEXT, TEXT, TEXT, TEXT),
  public.studio_match_payment(TEXT, TEXT, TEXT, BIGINT, TIMESTAMPTZ, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_access(UUID), public.studio_limit_auth(TEXT, TEXT),
  public.studio_start_export(UUID, UUID, TEXT, UUID, JSONB),
  public.studio_create_payment(UUID, TEXT, TEXT, TEXT, TEXT, TEXT),
  public.studio_match_payment(TEXT, TEXT, TEXT, BIGINT, TIMESTAMPTZ, TEXT, TEXT, JSONB)
  TO service_role;

COMMIT;
