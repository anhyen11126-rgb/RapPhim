const MAX_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');

export function parseAvatar(value) {
  if (typeof value !== 'string') throw new Error('Vui lòng cung cấp ảnh đại diện hợp lệ.');
  const avatar = value.trim();
  if (!avatar) return { avatar: '' };

  if (avatar.startsWith('data:')) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(avatar);
    if (!match) throw new Error('Chỉ hỗ trợ ảnh PNG, JPEG hoặc WebP.');
    const [, mime, encoded] = match;
    if (encoded.length > Math.ceil(MAX_BYTES / 3) * 4) throw new Error('Ảnh vượt quá 2 MB.');
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > MAX_BYTES) throw new Error('Ảnh vượt quá 2 MB.');
    if (bytes.toString('base64') !== encoded) throw new Error('Dữ liệu ảnh không hợp lệ.');

    const valid = {
      'image/png': () => bytes.length >= 57 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)
        && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.subarray(-12).equals(PNG_END),
      'image/jpeg': () => bytes.length >= 20 && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
        && bytes.subarray(-2).equals(Buffer.from('ffd9', 'hex')),
      'image/webp': () => bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF'
        && bytes.readUInt32LE(4) === bytes.length - 8 && bytes.toString('ascii', 8, 12) === 'WEBP'
        && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))
        && bytes.readUInt32LE(16) <= bytes.length - 20,
    };
    if (!valid[mime]()) throw new Error('Nội dung ảnh không khớp định dạng đã chọn.');
    return { image: { mime, bytes } };
  }

  const url = avatar.length <= 2048 ? URL.parse(avatar) : null;
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Chỉ nhận URL HTTPS không chứa thông tin đăng nhập.');
  }
  return { avatar: url.href };
}
