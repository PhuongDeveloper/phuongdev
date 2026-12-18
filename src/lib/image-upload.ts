export const imageUploadBucket = 'site-images';
export const maxImageUploadMb = 32;
export const maxImageUploadBytes = maxImageUploadMb * 1024 * 1024;

export const imageExtensions = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
]);

export const imageUploadAccept = Array.from(imageExtensions.keys()).join(',');

export function imageUploadError(type: unknown, size: unknown) {
  if (typeof type !== 'string' || !imageExtensions.has(type)) {
    return 'Chỉ chấp nhận ảnh JPEG, PNG, GIF và WebP.';
  }
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) {
    return 'Tệp ảnh trống hoặc không hợp lệ.';
  }
  if (size > maxImageUploadBytes) {
    return `Ảnh vượt quá ${maxImageUploadMb} MB.`;
  }
  return null;
}
