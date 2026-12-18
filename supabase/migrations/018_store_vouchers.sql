BEGIN;

CREATE TABLE IF NOT EXISTS public.store_vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
  visibility text NOT NULL CHECK (visibility IN ('hidden', 'public')),
  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value integer NOT NULL CHECK (discount_value > 0 AND (discount_type <> 'percent' OR discount_value <= 100)),
  minimum_amount bigint NOT NULL DEFAULT 0 CHECK (minimum_amount >= 0),
  first_order_only boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS voucher_id uuid REFERENCES public.store_vouchers(id),
  ADD COLUMN IF NOT EXISTS voucher_code text,
  ADD COLUMN IF NOT EXISTS discount_amount bigint NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);

CREATE INDEX IF NOT EXISTS orders_voucher_user_idx ON public.orders (user_id, status)
  WHERE status IN ('pending', 'completed');

ALTER TABLE public.store_vouchers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_vouchers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.store_vouchers TO service_role;

-- Use the same eligibility and VND rounding for quotes and atomic purchases.
CREATE OR REPLACE FUNCTION public.quote_store_voucher(
  p_user_id uuid, p_code text, p_subtotal bigint, p_lock boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $voucher$
DECLARE
  v_voucher store_vouchers%ROWTYPE;
  v_discount bigint;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_subtotal IS NULL OR p_subtotal <= 0 THEN
    RETURN jsonb_build_object('error', 'Voucher áp dụng cho gói có giá.');
  END IF;

  IF p_lock THEN
    -- Serialise voucher reservations for this customer and keep the offer stable during checkout.
    PERFORM pg_advisory_xact_lock(hashtextextended('voucher:' || p_user_id::text, 0));
    SELECT * INTO v_voucher FROM store_vouchers WHERE code = upper(btrim(p_code)) FOR SHARE;
  ELSE
    SELECT * INTO v_voucher FROM store_vouchers WHERE code = upper(btrim(p_code));
  END IF;

  IF NOT FOUND OR NOT v_voucher.is_active THEN
    RETURN jsonb_build_object('error', 'Voucher không hợp lệ hoặc đã ngừng áp dụng.');
  END IF;
  IF p_subtotal < v_voucher.minimum_amount THEN
    RETURN jsonb_build_object('error', 'Đơn hàng chưa đạt giá trị tối thiểu của voucher.');
  END IF;
  IF v_voucher.first_order_only AND EXISTS (
    SELECT 1
    FROM orders o
    LEFT JOIN transactions t ON t.id = o.transaction_id
    WHERE o.user_id = p_user_id
      AND (o.amount > 0 OR o.unit_price > 0 OR o.voucher_id IS NOT NULL)
      AND (
        o.status = 'completed'
        OR (o.status = 'pending' AND (t.status = 'completed'
          OR (t.status = 'pending' AND (t.expires_at IS NULL OR t.expires_at > v_now))))
      )
  ) THEN
    RETURN jsonb_build_object('error', 'Voucher chỉ dành cho tài khoản chưa có đơn mua hoàn tất hoặc đang chờ thanh toán.');
  END IF;

  v_discount := CASE WHEN v_voucher.discount_type = 'fixed' THEN v_voucher.discount_value
    ELSE floor(p_subtotal::numeric * v_voucher.discount_value / 100)::bigint END;
  v_discount := LEAST(p_subtotal, v_discount);
  IF v_discount < 1 THEN
    RETURN jsonb_build_object('error', 'Số tiền giảm của đơn này nhỏ hơn 1đ.');
  END IF;
  RETURN jsonb_build_object('id', v_voucher.id, 'code', v_voucher.code, 'discount', v_discount,
    'subtotal', p_subtotal, 'total', p_subtotal - v_discount);
END;
$voucher$;

REVOKE ALL ON FUNCTION public.quote_store_voucher(uuid, text, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_store_voucher(uuid, text, bigint, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.purchase_variant_with_wallet_voucher(
  p_user_id UUID,
  p_variant_id UUID,
  p_quantity INTEGER DEFAULT 1, p_voucher_code TEXT DEFAULT NULL, p_expected_total BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote jsonb;
  v_subtotal bigint;
  v_variant product_variants%ROWTYPE;
  v_product products%ROWTYPE;
  v_profile user_profiles%ROWTYPE;
  v_order_id UUID := gen_random_uuid();
  v_total BIGINT;
  v_key_ids UUID[] := '{}';
  v_delivery JSONB := '[]'::JSONB;
  v_first_key TEXT;
  v_available_keys INTEGER := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('voucher:' || p_user_id::text, 0));
  IF p_quantity < 1 OR p_quantity > 100 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Số lượng không hợp lệ');
  END IF;

  SELECT * INTO v_variant FROM product_variants
  WHERE id = p_variant_id FOR UPDATE;
  IF NOT FOUND OR NOT v_variant.is_active THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Gói sản phẩm không tồn tại hoặc đã dừng bán');
  END IF;

  SELECT * INTO v_product FROM products WHERE id = v_variant.product_id FOR UPDATE;
  IF NOT FOUND OR NOT v_product.is_active THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Sản phẩm đã dừng bán');
  END IF;

  IF p_quantity > v_variant.purchase_limit THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Vượt quá giới hạn mua cho mỗi đơn');
  END IF;

  IF v_variant.inventory_policy = 'finite' AND v_variant.stock_quantity < p_quantity THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Gói này không còn đủ hàng');
  END IF;

  v_total := v_variant.price * p_quantity;

  IF v_total = 0 AND EXISTS (
    SELECT 1 FROM orders
    WHERE user_id = p_user_id AND variant_id = p_variant_id
      AND amount = 0 AND discount_amount = 0 AND status = 'completed'
  ) THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Bạn đã nhận gói miễn phí này trước đó');
  END IF;

  SELECT * INTO v_profile FROM user_profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Không tìm thấy hồ sơ người dùng');
  END IF;
  v_subtotal := v_total;
  IF p_voucher_code IS NOT NULL THEN
    v_quote := public.quote_store_voucher(p_user_id, p_voucher_code, v_subtotal, true);
    IF v_quote ? 'error' THEN
      RETURN jsonb_build_object('success', false, 'error', v_quote->>'error');
    END IF;
    v_total := (v_quote->>'total')::bigint;
    IF p_expected_total IS DISTINCT FROM (v_quote->>'total')::bigint THEN
      RETURN jsonb_build_object('success', false, 'error', 'Giá sau giảm đã thay đổi. Hãy áp dụng lại voucher.');
    END IF;
  END IF;

  IF v_profile.coin_balance < v_total THEN
    RETURN jsonb_build_object(
      'success', FALSE,
      'error', 'Số dư ví không đủ',
      'need_recharge', TRUE,
      'balance', v_profile.coin_balance,
      'required', v_total
    );
  END IF;

  IF v_product.has_key THEN
    SELECT COALESCE(array_agg(k.id), '{}'),
           COALESCE(jsonb_agg(jsonb_build_object('key', k.key_value, 'type', k.key_type)), '[]'::JSONB),
           MIN(k.key_value), COUNT(*)::INTEGER
    INTO v_key_ids, v_delivery, v_first_key, v_available_keys
    FROM (
      SELECT pk.id, pk.key_value, pk.key_type
      FROM product_keys pk
      WHERE pk.variant_id = p_variant_id
        AND pk.key_type = v_variant.key_type
        AND pk.is_used = FALSE
        AND pk.reserved_order_id IS NULL
      ORDER BY pk.created_at
      LIMIT p_quantity
      FOR UPDATE SKIP LOCKED
    ) k;

    IF v_available_keys < p_quantity THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Kho key của gói này đã hết');
    END IF;
  ELSE
    v_delivery := jsonb_build_array(jsonb_build_object(
      'download_url', COALESCE(v_variant.download_url, v_product.download_url),
      'note', COALESCE(v_variant.delivery_note, v_product.delivery_note)
    ));
  END IF;

  UPDATE user_profiles
  SET coin_balance = coin_balance - v_total,
      total_spent = total_spent + v_total,
      updated_at = NOW()
  WHERE id = p_user_id;

  INSERT INTO orders (
    id, user_id, product_id, product_title, variant_id, variant_name, sku,
    unit_price, quantity, amount, payment_method, status, key_id, key_value,
    delivery_data, completed_at
  ) VALUES (
    v_order_id, p_user_id, v_product.id, v_product.title, v_variant.id,
    v_variant.name, v_variant.sku, v_variant.price, p_quantity, v_total,
    CASE WHEN v_subtotal = 0 THEN 'free_trial' ELSE 'coin' END,
    'completed', v_key_ids[1], v_first_key, v_delivery, NOW()
  );
  IF v_quote IS NOT NULL THEN
    UPDATE orders SET voucher_id = (v_quote->>'id')::uuid,
      voucher_code = v_quote->>'code', discount_amount = (v_quote->>'discount')::bigint
    WHERE id = v_order_id;
  END IF;

  IF array_length(v_key_ids, 1) IS NOT NULL THEN
    UPDATE product_keys
    SET is_used = TRUE, used_by = p_user_id, used_at = NOW(), order_id = v_order_id
    WHERE id = ANY(v_key_ids);
  END IF;

  IF v_variant.inventory_policy = 'finite' THEN
    UPDATE product_variants
    SET stock_quantity = stock_quantity - p_quantity,
        sold_count = sold_count + p_quantity
    WHERE id = p_variant_id;
  ELSE
    UPDATE product_variants SET sold_count = sold_count + p_quantity WHERE id = p_variant_id;
  END IF;
  UPDATE products SET total_sold = total_sold + p_quantity WHERE id = v_product.id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'order_id', v_order_id,
    'amount', v_total,
    'delivery_data', v_delivery,
    'key_value', v_first_key,
    'download_url', COALESCE(v_variant.download_url, v_product.download_url),
    'delivery_intro', v_product.delivery_intro,
    'delivery_note', COALESCE(v_variant.delivery_note, v_product.delivery_note),
    'new_balance', v_profile.coin_balance - v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purchase_variant_with_wallet_voucher(uuid, uuid, integer, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_variant_with_wallet_voucher(uuid, uuid, integer, text, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.create_bank_variant_purchase_voucher(
  p_user_id UUID,
  p_variant_id UUID,
  p_quantity INTEGER,
  p_transaction_code TEXT,
  p_expires_at TIMESTAMPTZ, p_voucher_code TEXT DEFAULT NULL, p_expected_total BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote jsonb;
  v_subtotal bigint;
  v_variant product_variants%ROWTYPE;
  v_product products%ROWTYPE;
  v_order_id UUID := gen_random_uuid();
  v_transaction_id UUID := gen_random_uuid();
  v_total BIGINT;
  v_key_ids UUID[] := '{}';
  v_available_keys INTEGER := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('voucher:' || p_user_id::text, 0));
  IF p_quantity < 1 OR p_quantity > 100 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Số lượng không hợp lệ');
  END IF;

  SELECT * INTO v_variant FROM product_variants WHERE id = p_variant_id FOR UPDATE;
  IF NOT FOUND OR NOT v_variant.is_active OR p_quantity > v_variant.purchase_limit THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Gói sản phẩm không hợp lệ');
  END IF;
  SELECT * INTO v_product FROM products WHERE id = v_variant.product_id FOR UPDATE;
  IF NOT FOUND OR NOT v_product.is_active THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Sản phẩm đã dừng bán');
  END IF;

  v_total := v_variant.price * p_quantity;
  v_subtotal := v_total;
  IF p_voucher_code IS NOT NULL THEN
    v_quote := public.quote_store_voucher(p_user_id, p_voucher_code, v_subtotal, true);
    IF v_quote ? 'error' THEN
      RETURN jsonb_build_object('success', false, 'error', v_quote->>'error');
    END IF;
    v_total := (v_quote->>'total')::bigint;
    IF p_expected_total IS DISTINCT FROM (v_quote->>'total')::bigint THEN
      RETURN jsonb_build_object('success', false, 'error', 'Giá sau giảm đã thay đổi. Hãy áp dụng lại voucher.');
    END IF;
    IF v_total = 0 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Đơn đã được giảm hết. Chọn thanh toán bằng ví để nhận.');
    END IF;
  END IF;

  IF v_total <= 0 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Gói miễn phí không cần chuyển khoản');
  END IF;
  IF v_variant.inventory_policy = 'finite' AND v_variant.stock_quantity < p_quantity THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Gói này không còn đủ hàng');
  END IF;

  IF v_product.has_key THEN
    SELECT COALESCE(array_agg(k.id), '{}'), COUNT(*)::INTEGER
    INTO v_key_ids, v_available_keys
    FROM (
      SELECT pk.id
      FROM product_keys pk
      WHERE pk.variant_id = p_variant_id
        AND pk.key_type = v_variant.key_type
        AND pk.is_used = FALSE
        AND pk.reserved_order_id IS NULL
      ORDER BY pk.created_at
      LIMIT p_quantity
      FOR UPDATE SKIP LOCKED
    ) k;
    IF v_available_keys < p_quantity THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Kho key của gói này đã hết');
    END IF;
  END IF;

  INSERT INTO transactions (
    id, user_id, amount, coin_amount, status, transaction_code,
    payment_method, purpose, expires_at
  ) VALUES (
    v_transaction_id, p_user_id, v_total, 0, 'pending', p_transaction_code,
    'bank_qr', 'order', p_expires_at
  );

  INSERT INTO orders (
    id, user_id, product_id, product_title, variant_id, variant_name, sku,
    unit_price, quantity, amount, payment_method, status, transaction_id,
    inventory_reserved
  ) VALUES (
    v_order_id, p_user_id, v_product.id, v_product.title, v_variant.id,
    v_variant.name, v_variant.sku, v_variant.price, p_quantity, v_total,
    'bank_qr', 'pending', v_transaction_id,
    v_variant.inventory_policy = 'finite'
  );
  IF v_quote IS NOT NULL THEN
    UPDATE orders SET voucher_id = (v_quote->>'id')::uuid,
      voucher_code = v_quote->>'code', discount_amount = (v_quote->>'discount')::bigint
    WHERE id = v_order_id;
  END IF;

  IF v_variant.inventory_policy = 'finite' THEN
    UPDATE product_variants
    SET stock_quantity = stock_quantity - p_quantity
    WHERE id = p_variant_id;
  END IF;

  IF array_length(v_key_ids, 1) IS NOT NULL THEN
    UPDATE product_keys SET reserved_order_id = v_order_id WHERE id = ANY(v_key_ids);
  END IF;

  RETURN jsonb_build_object(
    'success', TRUE,
    'order_id', v_order_id,
    'transaction_id', v_transaction_id,
    'transaction_code', p_transaction_code,
    'amount', v_total,
    'expires_at', p_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_bank_variant_purchase_voucher(uuid, uuid, integer, text, timestamptz, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_bank_variant_purchase_voucher(uuid, uuid, integer, text, timestamptz, text, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.purchase_completed_nso_build_voucher(
  p_job_id UUID, p_user_id UUID, p_version_code TEXT, p_server_name TEXT,
  p_server_host TEXT, p_server_port INTEGER, p_idempotency_key UUID,
  p_output_kind TEXT, p_output_path TEXT, p_output_name TEXT, p_output_size BIGINT, p_voucher_code TEXT DEFAULT NULL, p_expected_total BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote jsonb;
  v_subtotal bigint;
  v_version nso_build_versions%ROWTYPE;
  v_profile user_profiles%ROWTYPE;
  v_existing nso_build_jobs%ROWTYPE;
  v_settings nso_builder_settings%ROWTYPE;
  v_price BIGINT;
  v_name TEXT := btrim(p_server_name);
  v_host TEXT := lower(btrim(p_server_host));
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('voucher:' || p_user_id::text, 0));
  SELECT * INTO v_existing FROM nso_build_jobs
  WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object('success', TRUE, 'job_id', v_existing.id,
      'price', v_existing.price, 'duplicate', TRUE, 'output_path', v_existing.output_path);
  END IF;

  SELECT * INTO v_settings FROM nso_builder_settings WHERE id = TRUE;
  IF NOT FOUND OR NOT v_settings.is_active THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Dịch vụ tạo JAR đang tạm dừng');
  END IF;
  IF char_length(v_name) < 2 OR char_length(v_name) > 40 OR v_name ~ '[\x00-\x1F\\/:,*?"<>|]' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Tên server không hợp lệ');
  END IF;
  IF char_length(v_host) < 1 OR char_length(v_host) > 253
     OR v_host !~ '^(localhost|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?))*|([0-9]{1,3}\.){3}[0-9]{1,3})$'
     OR (v_host ~ '^\d{1,3}(\.\d{1,3}){3}$' AND EXISTS (
       SELECT 1 FROM unnest(string_to_array(v_host, '.')) AS octet WHERE octet::INTEGER > 255
     )) THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'IP hoặc tên miền không hợp lệ');
  END IF;
  IF p_server_port < 1 OR p_server_port > 65535 OR p_output_size < 100000
     OR p_output_kind NOT IN ('single', 'clone_bundle') OR p_output_path = ''
     OR (p_output_kind = 'single' AND p_output_name !~ '^[a-zA-Z0-9._-]+\.jar$')
     OR (p_output_kind = 'clone_bundle' AND p_output_name !~ '^[a-zA-Z0-9._-]+\.zip$') THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Thông tin file đầu ra không hợp lệ');
  END IF;

  SELECT * INTO v_version FROM nso_build_versions WHERE code = p_version_code FOR UPDATE;
  IF NOT FOUND OR NOT v_version.is_active THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Phiên bản không còn được bán');
  END IF;
  v_price := v_version.price + CASE WHEN p_output_kind = 'clone_bundle'
    THEN v_version.clone_bundle_price ELSE 0 END;
  SELECT * INTO v_profile FROM user_profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Không tìm thấy hồ sơ người dùng');
  END IF;
  IF (SELECT COUNT(*) FROM nso_build_jobs WHERE user_id = p_user_id AND created_at > NOW() - INTERVAL '1 hour') >= 10 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Bạn đã tạo quá nhiều file trong một giờ. Vui lòng thử lại sau');
  END IF;
  v_subtotal := v_price;
  IF p_voucher_code IS NOT NULL THEN
    v_quote := public.quote_store_voucher(p_user_id, p_voucher_code, v_subtotal, true);
    IF v_quote ? 'error' THEN
      RETURN jsonb_build_object('success', false, 'error', v_quote->>'error');
    END IF;
    v_price := (v_quote->>'total')::bigint;
    IF p_expected_total IS DISTINCT FROM (v_quote->>'total')::bigint THEN
      RETURN jsonb_build_object('success', false, 'error', 'Giá sau giảm đã thay đổi. Hãy áp dụng lại voucher.');
    END IF;
  END IF;

  IF v_profile.coin_balance < v_price THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Số dư ví không đủ',
      'need_recharge', TRUE, 'balance', v_profile.coin_balance, 'required', v_price);
  END IF;

  UPDATE user_profiles SET coin_balance = coin_balance - v_price,
    total_spent = total_spent + v_price, updated_at = NOW() WHERE id = p_user_id;
  INSERT INTO nso_build_jobs (
    id, user_id, version_code, server_name, server_host, server_port, price, output_kind,
    idempotency_key, output_path, output_name, output_size
  ) VALUES (
    p_job_id, p_user_id, v_version.code, v_name, v_host, p_server_port, v_price, p_output_kind,
    p_idempotency_key, p_output_path, p_output_name, p_output_size
  );
  INSERT INTO orders (
    id, user_id, product_id, product_title, variant_name, sku, unit_price,
    quantity, amount, payment_method, status, delivery_data, completed_at
  ) VALUES (
    p_job_id, p_user_id, '00000000-0000-4000-8000-000000000015',
    'Tạo game Ninja School',
    v_version.name || CASE WHEN p_output_kind = 'clone_bundle' THEN ' · Trọn bộ x1–x24' ELSE ' · Bản thường' END,
    'NSO-JAR-' || upper(v_version.code) || CASE WHEN p_output_kind = 'clone_bundle' THEN '-FULL' ELSE '-X1' END,
    v_subtotal, 1, v_price, CASE WHEN v_subtotal = 0 THEN 'free_trial' ELSE 'coin' END,
    'completed', jsonb_build_array(jsonb_build_object(
      'type', 'nso_build', 'job_id', p_job_id,
      'download_url', '/api/nso-builder/jobs/' || p_job_id || '/download'
    )), NOW()
  );
  IF v_quote IS NOT NULL THEN
    UPDATE orders SET voucher_id = (v_quote->>'id')::uuid,
      voucher_code = v_quote->>'code', discount_amount = (v_quote->>'discount')::bigint
    WHERE id = p_job_id;
  END IF;
  UPDATE nso_build_versions SET sold_count = sold_count + 1 WHERE code = v_version.code;
  UPDATE products SET total_sold = total_sold + 1
  WHERE id = '00000000-0000-4000-8000-000000000015';

  RETURN jsonb_build_object('success', TRUE, 'job_id', p_job_id, 'price', v_price,
    'order_id', p_job_id, 'new_balance', v_profile.coin_balance - v_price,
    'output_path', p_output_path);
END;
$$;

REVOKE ALL ON FUNCTION public.purchase_completed_nso_build_voucher(uuid, uuid, text, text, text, integer, uuid, text, text, text, bigint, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_completed_nso_build_voucher(uuid, uuid, text, text, text, integer, uuid, text, text, text, bigint, text, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.purchase_nso_server_access_voucher(
  p_order_id UUID, p_user_id UUID, p_offer_id UUID, p_server_name TEXT,
  p_server_host TEXT, p_server_port INTEGER, p_idempotency_key UUID, p_voucher_code TEXT DEFAULT NULL, p_expected_total BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote jsonb;
  v_subtotal bigint;
  v_price bigint;
  v_offer nso_platform_offers%ROWTYPE;
  v_channel nso_platform_channels%ROWTYPE;
  v_profile user_profiles%ROWTYPE;
  v_access nso_server_access%ROWTYPE;
  v_existing_order nso_access_orders%ROWTYPE;
  v_name TEXT := btrim(p_server_name);
  v_host TEXT := lower(btrim(p_server_host));
  v_expires_at TIMESTAMPTZ;
  v_access_found BOOLEAN := FALSE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('voucher:' || p_user_id::text, 0));
  SELECT * INTO v_existing_order FROM nso_access_orders
  WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    SELECT * INTO v_access FROM nso_server_access WHERE id = v_existing_order.access_id;
    SELECT * INTO v_channel FROM nso_platform_channels WHERE id = v_access.channel_id;
    RETURN jsonb_build_object('success', TRUE, 'duplicate', TRUE, 'access_id', v_access.id,
      'price', v_existing_order.price, 'expires_at', v_access.expires_at,
      'download_url', v_channel.download_url);
  END IF;

  IF char_length(v_name) < 2 OR char_length(v_name) > 40 OR v_name ~ '[\x00-\x1F\\/:,*?"<>|]' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Tên server không hợp lệ');
  END IF;
  IF char_length(v_host) < 1 OR char_length(v_host) > 253
     OR v_host !~ '^(localhost|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?))*|([0-9]{1,3}\.){3}[0-9]{1,3})$'
     OR (v_host ~ '^\d{1,3}(\.\d{1,3}){3}$' AND EXISTS (
       SELECT 1 FROM unnest(string_to_array(v_host, '.')) AS octet WHERE octet::INTEGER > 255
     )) OR p_server_port < 1 OR p_server_port > 65535 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'IP, tên miền hoặc port không hợp lệ');
  END IF;

  SELECT * INTO v_offer FROM nso_platform_offers WHERE id = p_offer_id FOR UPDATE;
  IF NOT FOUND OR NOT v_offer.is_active THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Gói này đang tạm dừng');
  END IF;
  SELECT * INTO v_channel FROM nso_platform_channels WHERE id = v_offer.channel_id FOR UPDATE;
  IF NOT FOUND OR NOT v_channel.is_active OR COALESCE(btrim(v_channel.download_url), '') = '' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Bản tải này chưa sẵn sàng');
  END IF;
  IF (v_channel.platform = 'ios' AND v_offer.duration_days = 0)
     OR (v_channel.platform IN ('apk', 'pc') AND v_offer.duration_days <> 0) THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Thời hạn gói không hợp lệ');
  END IF;
  IF (SELECT COUNT(*) FROM nso_access_orders WHERE user_id = p_user_id
      AND created_at > NOW() - INTERVAL '1 hour') >= 20 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Bạn đã tạo quá nhiều yêu cầu trong một giờ');
  END IF;

  SELECT * INTO v_profile FROM user_profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Không tìm thấy hồ sơ người dùng');
  END IF;
  v_price := v_offer.price;
  v_subtotal := v_price;
  IF p_voucher_code IS NOT NULL THEN
    v_quote := public.quote_store_voucher(p_user_id, p_voucher_code, v_subtotal, true);
    IF v_quote ? 'error' THEN
      RETURN jsonb_build_object('success', false, 'error', v_quote->>'error');
    END IF;
    v_price := (v_quote->>'total')::bigint;
    IF p_expected_total IS DISTINCT FROM (v_quote->>'total')::bigint THEN
      RETURN jsonb_build_object('success', false, 'error', 'Giá sau giảm đã thay đổi. Hãy áp dụng lại voucher.');
    END IF;
  END IF;

  IF v_profile.coin_balance < v_price THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Số dư ví không đủ',
      'need_recharge', TRUE, 'balance', v_profile.coin_balance, 'required', v_price);
  END IF;

  SELECT * INTO v_access FROM nso_server_access
  WHERE user_id = p_user_id AND channel_id = v_channel.id AND server_name = v_name
    AND server_host = v_host AND server_port = p_server_port
  FOR UPDATE;
  v_access_found := FOUND;

  IF v_access_found AND v_offer.duration_days = 0 AND v_access.status = 'active' AND v_access.expires_at IS NULL THEN
    RETURN jsonb_build_object('success', FALSE,
      'error', 'Server này đã có quyền vĩnh viễn trên bản tải đã chọn');
  END IF;

  IF v_offer.duration_days = 0 THEN
    v_expires_at := NULL;
  ELSE
    v_expires_at := GREATEST(COALESCE(v_access.expires_at, NOW()), NOW())
      + make_interval(days => v_offer.duration_days);
  END IF;

  UPDATE user_profiles SET coin_balance = coin_balance - v_price,
    total_spent = total_spent + v_price, updated_at = NOW() WHERE id = p_user_id;

  IF v_access_found THEN
    UPDATE nso_server_access SET status = 'active', expires_at = v_expires_at,
      total_paid = total_paid + v_price, purchase_count = purchase_count + 1,
      updated_at = NOW() WHERE id = v_access.id RETURNING * INTO v_access;
  ELSE
    INSERT INTO nso_server_access (
      user_id, channel_id, server_name, server_host, server_port, expires_at,
      total_paid, purchase_count
    ) VALUES (
      p_user_id, v_channel.id, v_name, v_host, p_server_port, v_expires_at,
      v_price, 1
    ) RETURNING * INTO v_access;
  END IF;

  INSERT INTO nso_access_orders (id, user_id, access_id, offer_id, price, duration_days, idempotency_key)
  VALUES (p_order_id, p_user_id, v_access.id, v_offer.id, v_price,
    v_offer.duration_days, p_idempotency_key);

  INSERT INTO orders (
    id, user_id, product_id, product_title, variant_name, sku, unit_price,
    quantity, amount, payment_method, status, delivery_data, completed_at
  ) VALUES (
    p_order_id, p_user_id, '00000000-0000-4000-8000-000000000015',
    'Tạo game Ninja School', v_channel.name || ' · ' || v_offer.name,
    'NSO-' || upper(v_channel.platform) || '-' || upper(v_channel.version_code),
    v_subtotal, 1, v_price,
    CASE WHEN v_subtotal = 0 THEN 'free_trial' ELSE 'coin' END,
    'completed', jsonb_build_array(jsonb_build_object(
      'type', 'nso_access', 'access_id', v_access.id,
      'download_url', v_channel.download_url
    )), NOW()
  );
  IF v_quote IS NOT NULL THEN
    UPDATE orders SET voucher_id = (v_quote->>'id')::uuid,
      voucher_code = v_quote->>'code', discount_amount = (v_quote->>'discount')::bigint
    WHERE id = p_order_id;
  END IF;
  UPDATE products SET total_sold = total_sold + 1
  WHERE id = '00000000-0000-4000-8000-000000000015';

  RETURN jsonb_build_object('success', TRUE, 'access_id', v_access.id,
    'order_id', p_order_id, 'price', v_price,
    'new_balance', v_profile.coin_balance - v_price,
    'expires_at', v_access.expires_at, 'download_url', v_channel.download_url);
END;
$$;

REVOKE ALL ON FUNCTION public.purchase_nso_server_access_voucher(uuid, uuid, uuid, text, text, integer, uuid, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_nso_server_access_voucher(uuid, uuid, uuid, text, text, integer, uuid, text, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.create_nso_bank_purchase_voucher(
  p_user_id UUID, p_purchase_kind TEXT, p_version_code TEXT, p_output_kind TEXT,
  p_offer_id UUID, p_server_name TEXT, p_server_host TEXT, p_server_port INTEGER,
  p_idempotency_key UUID, p_transaction_code TEXT, p_expires_at TIMESTAMPTZ, p_voucher_code TEXT DEFAULT NULL, p_expected_total BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote jsonb;
  v_subtotal bigint;
  v_version nso_build_versions%ROWTYPE;
  v_offer nso_platform_offers%ROWTYPE;
  v_channel nso_platform_channels%ROWTYPE;
  v_existing nso_payment_orders%ROWTYPE;
  v_profile user_profiles%ROWTYPE;
  v_transaction_id UUID := gen_random_uuid();
  v_order_id UUID := gen_random_uuid();
  v_payment_id UUID := gen_random_uuid();
  v_price BIGINT;
  v_variant_name TEXT;
  v_sku TEXT;
  v_name TEXT := btrim(p_server_name);
  v_host TEXT := lower(btrim(p_server_host));
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('voucher:' || p_user_id::text, 0));
  SELECT * INTO v_existing FROM nso_payment_orders
  WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', TRUE, 'duplicate', TRUE, 'payment_id', v_existing.id,
      'transaction_id', v_existing.transaction_id, 'order_id', v_existing.order_id,
      'amount', v_existing.price,
      'transaction_code', (SELECT transaction_code FROM transactions WHERE id = v_existing.transaction_id),
      'expires_at', (SELECT expires_at FROM transactions WHERE id = v_existing.transaction_id)
    );
  END IF;

  IF p_purchase_kind NOT IN ('jar', 'access') THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Loại đơn không hợp lệ');
  END IF;
  IF char_length(v_name) < 2 OR char_length(v_name) > 40 OR v_name ~ '[\x00-\x1F\\/:,*?"<>|]' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Tên server không hợp lệ');
  END IF;
  IF char_length(v_host) < 1 OR char_length(v_host) > 253
     OR v_host !~ '^(localhost|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?))*|([0-9]{1,3}\.){3}[0-9]{1,3})$'
     OR (v_host ~ '^\d{1,3}(\.\d{1,3}){3}$' AND EXISTS (
       SELECT 1 FROM unnest(string_to_array(v_host, '.')) AS octet WHERE octet::INTEGER > 255
     )) OR p_server_port < 1 OR p_server_port > 65535 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'IP, tên miền hoặc port không hợp lệ');
  END IF;

  SELECT * INTO v_profile FROM user_profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Không tìm thấy hồ sơ người dùng');
  END IF;
  IF (SELECT COUNT(*) FROM nso_payment_orders WHERE user_id = p_user_id
      AND created_at > NOW() - INTERVAL '1 hour') >= 10 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Bạn đã tạo quá nhiều mã thanh toán trong một giờ');
  END IF;

  IF p_purchase_kind = 'jar' THEN
    IF p_output_kind NOT IN ('single', 'clone_bundle') THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Gói JAR không hợp lệ');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM nso_builder_settings WHERE id = TRUE AND is_active = TRUE) THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Dịch vụ tạo JAR đang tạm dừng');
    END IF;
    SELECT * INTO v_version FROM nso_build_versions
    WHERE code = p_version_code AND is_active = TRUE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Phiên bản không còn được bán');
    END IF;
    v_price := v_version.price + CASE WHEN p_output_kind = 'clone_bundle'
      THEN v_version.clone_bundle_price ELSE 0 END;
    v_variant_name := v_version.name || CASE WHEN p_output_kind = 'clone_bundle'
      THEN ' · Trọn bộ x1–x24' ELSE ' · Bản thường' END;
    v_sku := 'NSO-JAR-' || upper(v_version.code) || CASE WHEN p_output_kind = 'clone_bundle'
      THEN '-FULL' ELSE '-X1' END;
  ELSE
    SELECT * INTO v_offer FROM nso_platform_offers WHERE id = p_offer_id AND is_active = TRUE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Gói này đang tạm dừng');
    END IF;
    SELECT * INTO v_channel FROM nso_platform_channels
    WHERE id = v_offer.channel_id AND is_active = TRUE;
    IF NOT FOUND OR COALESCE(btrim(v_channel.download_url), '') = '' THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Bản tải này chưa sẵn sàng');
    END IF;
    IF v_offer.duration_days = 0 AND EXISTS (
      SELECT 1 FROM nso_server_access WHERE user_id = p_user_id
        AND channel_id = v_channel.id AND server_name = v_name
        AND server_host = v_host AND server_port = p_server_port
        AND status = 'active' AND expires_at IS NULL
    ) THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Server này đã có quyền vĩnh viễn');
    END IF;
    v_price := v_offer.price;
    v_variant_name := v_channel.name || ' · ' || v_offer.name;
    v_sku := 'NSO-' || upper(v_channel.platform) || '-' || upper(v_channel.version_code);
  END IF;

  v_subtotal := v_price;
  IF p_voucher_code IS NOT NULL THEN
    v_quote := public.quote_store_voucher(p_user_id, p_voucher_code, v_subtotal, true);
    IF v_quote ? 'error' THEN
      RETURN jsonb_build_object('success', false, 'error', v_quote->>'error');
    END IF;
    v_price := (v_quote->>'total')::bigint;
    IF p_expected_total IS DISTINCT FROM (v_quote->>'total')::bigint THEN
      RETURN jsonb_build_object('success', false, 'error', 'Giá sau giảm đã thay đổi. Hãy áp dụng lại voucher.');
    END IF;
    IF v_price = 0 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Đơn đã được giảm hết. Chọn thanh toán bằng ví để nhận.');
    END IF;
  END IF;

  IF v_price <= 0 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Gói miễn phí không cần thanh toán QR');
  END IF;

  INSERT INTO transactions (
    id, user_id, amount, coin_amount, status, transaction_code,
    payment_method, purpose, expires_at
  ) VALUES (
    v_transaction_id, p_user_id, v_price, 0, 'pending', p_transaction_code,
    'bank_qr', 'order', p_expires_at
  );
  INSERT INTO orders (
    id, user_id, product_id, product_title, variant_name, sku, unit_price,
    quantity, amount, payment_method, status, transaction_id, delivery_data
  ) VALUES (
    v_order_id, p_user_id, '00000000-0000-4000-8000-000000000015',
    'Tạo game Ninja School', v_variant_name, v_sku, v_subtotal, 1, v_price,
    'bank_qr', 'pending', v_transaction_id, '[]'::JSONB
  );
  IF v_quote IS NOT NULL THEN
    UPDATE orders SET voucher_id = (v_quote->>'id')::uuid,
      voucher_code = v_quote->>'code', discount_amount = (v_quote->>'discount')::bigint
    WHERE id = v_order_id;
  END IF;
  INSERT INTO nso_payment_orders (
    id, transaction_id, order_id, user_id, purchase_kind, version_code,
    output_kind, offer_id, server_name, server_host, server_port,
    idempotency_key, price
  ) VALUES (
    v_payment_id, v_transaction_id, v_order_id, p_user_id, p_purchase_kind,
    CASE WHEN p_purchase_kind = 'jar' THEN p_version_code ELSE NULL END,
    CASE WHEN p_purchase_kind = 'jar' THEN p_output_kind ELSE NULL END,
    CASE WHEN p_purchase_kind = 'access' THEN p_offer_id ELSE NULL END,
    v_name, v_host, p_server_port, p_idempotency_key, v_price
  );

  RETURN jsonb_build_object(
    'success', TRUE, 'payment_id', v_payment_id, 'transaction_id', v_transaction_id,
    'order_id', v_order_id, 'transaction_code', p_transaction_code,
    'amount', v_price, 'expires_at', p_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_nso_bank_purchase_voucher(uuid, text, text, text, uuid, text, text, integer, uuid, text, timestamptz, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_nso_bank_purchase_voucher(uuid, text, text, text, uuid, text, text, integer, uuid, text, timestamptz, text, bigint) TO service_role;

-- Existing callers also take the customer lock during checkout.
CREATE OR REPLACE FUNCTION public.purchase_variant_with_wallet(
  p_user_id UUID,
  p_variant_id UUID,
  p_quantity INTEGER DEFAULT 1
)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $legacy$
  SELECT public.purchase_variant_with_wallet_voucher(p_user_id,p_variant_id,p_quantity, NULL);
$legacy$;
REVOKE ALL ON FUNCTION public.purchase_variant_with_wallet(uuid,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_variant_with_wallet(uuid,uuid,integer) TO service_role;

CREATE OR REPLACE FUNCTION public.create_bank_variant_purchase(
  p_user_id UUID,
  p_variant_id UUID,
  p_quantity INTEGER,
  p_transaction_code TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $legacy$
  SELECT public.create_bank_variant_purchase_voucher(p_user_id,p_variant_id,p_quantity,p_transaction_code,p_expires_at, NULL);
$legacy$;
REVOKE ALL ON FUNCTION public.create_bank_variant_purchase(uuid,uuid,integer,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_bank_variant_purchase(uuid,uuid,integer,text,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.purchase_completed_nso_build(
  p_job_id UUID, p_user_id UUID, p_version_code TEXT, p_server_name TEXT,
  p_server_host TEXT, p_server_port INTEGER, p_idempotency_key UUID,
  p_output_kind TEXT, p_output_path TEXT, p_output_name TEXT, p_output_size BIGINT
)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $legacy$
  SELECT public.purchase_completed_nso_build_voucher(p_job_id,p_user_id,p_version_code,p_server_name,p_server_host,p_server_port,p_idempotency_key,p_output_kind,p_output_path,p_output_name,p_output_size, NULL);
$legacy$;
REVOKE ALL ON FUNCTION public.purchase_completed_nso_build(uuid,uuid,text,text,text,integer,uuid,text,text,text,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_completed_nso_build(uuid,uuid,text,text,text,integer,uuid,text,text,text,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.purchase_nso_server_access(
  p_order_id UUID, p_user_id UUID, p_offer_id UUID, p_server_name TEXT,
  p_server_host TEXT, p_server_port INTEGER, p_idempotency_key UUID
)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $legacy$
  SELECT public.purchase_nso_server_access_voucher(p_order_id,p_user_id,p_offer_id,p_server_name,p_server_host,p_server_port,p_idempotency_key, NULL);
$legacy$;
REVOKE ALL ON FUNCTION public.purchase_nso_server_access(uuid,uuid,uuid,text,text,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_nso_server_access(uuid,uuid,uuid,text,text,integer,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.create_nso_bank_purchase(
  p_user_id UUID, p_purchase_kind TEXT, p_version_code TEXT, p_output_kind TEXT,
  p_offer_id UUID, p_server_name TEXT, p_server_host TEXT, p_server_port INTEGER,
  p_idempotency_key UUID, p_transaction_code TEXT, p_expires_at TIMESTAMPTZ
)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $legacy$
  SELECT public.create_nso_bank_purchase_voucher(p_user_id,p_purchase_kind,p_version_code,p_output_kind,p_offer_id,p_server_name,p_server_host,p_server_port,p_idempotency_key,p_transaction_code,p_expires_at, NULL);
$legacy$;
REVOKE ALL ON FUNCTION public.create_nso_bank_purchase(uuid,text,text,text,uuid,text,text,integer,uuid,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_nso_bank_purchase(uuid,text,text,text,uuid,text,text,integer,uuid,text,timestamptz) TO service_role;

COMMIT;
