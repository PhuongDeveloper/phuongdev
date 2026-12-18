import { randomUUID } from 'node:crypto';
import { getAdminSession } from '@/lib/auth/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { imageExtensions, imageUploadBucket, imageUploadError } from '@/lib/image-upload';

export const dynamic = 'force-dynamic';

function storageFailure(operation: string, error: unknown) {
  const status = (error as { statusCode?: string })?.statusCode;
  console.error('Image storage error', { operation, status });
  return Response.json({ error: 'Kho ảnh chưa nhận được yêu cầu. Vui lòng thử lại.' }, { status: 502 });
}

export async function POST(request: Request) {
  if (!await getAdminSession()) {
    return Response.json(
      { error: 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.' },
      { status: 401 },
    );
  }

  // Older clients still send the file as multipart. Current clients send metadata
  // and upload directly to storage using the signed path.
  const multipart = request.headers.get('content-type')?.startsWith('multipart/form-data');
  const body = multipart ? null : await request.json().catch(() => null);
  const file = multipart ? (await request.formData().catch(() => null))?.get('image') : null;
  if (multipart && !(file instanceof File)) {
    return Response.json({ error: 'Không tìm thấy tệp ảnh.' }, { status: 400 });
  }
  const type = file instanceof File ? file.type : body?.type;
  const size = file instanceof File ? file.size : body?.size;
  const invalid = imageUploadError(type, size);
  if (invalid) return Response.json({ error: invalid }, { status: 400 });

  try {
    const storage = createAdminClient().storage.from(imageUploadBucket);
    const path = `${randomUUID()}.${imageExtensions.get(type)}`;
    const { data: { publicUrl: url } } = storage.getPublicUrl(path);
    if (file instanceof File) {
      const { error } = await storage.upload(path, file, { cacheControl: '31536000' });
      if (error) return storageFailure('upload', error);
      return Response.json({ url, thumb_url: url });
    }

    const { data, error } = await storage.createSignedUploadUrl(path);
    if (error) return storageFailure('sign', error);
    return Response.json({ path, token: data.token, url });
  } catch (error) {
    return storageFailure('request', error);
  }
}
