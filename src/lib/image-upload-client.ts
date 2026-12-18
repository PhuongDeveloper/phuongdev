'use client';

import { imageUploadBucket, imageUploadError, maxImageUploadMb } from '@/lib/image-upload';
import { createClient } from '@/lib/supabase/client';

export async function uploadImage(file: File): Promise<string> {
  const validationError = imageUploadError(file.type, file.size);
  if (validationError) throw new Error(validationError);

  const response = await fetch('/api/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: file.type, size: file.size }),
    cache: 'no-store',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.path || !data?.token || !data?.url) {
    throw new Error(data?.error || 'Không thể bắt đầu tải ảnh. Vui lòng thử lại.');
  }

  const { error } = await createClient().storage.from(imageUploadBucket)
    .uploadToSignedUrl(data.path, data.token, file, { cacheControl: '31536000' });
  if (error) {
    throw new Error('statusCode' in error && String(error.statusCode) === '413'
      ? `Ảnh vượt quá ${maxImageUploadMb} MB.`
      : 'Không thể lưu ảnh vào kho. Vui lòng thử lại.');
  }
  return data.url;
}
