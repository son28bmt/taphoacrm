export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const missing = () => new HttpError(404, 'Không tìm thấy dữ liệu.');
export const forbidden = () => new HttpError(403, 'Bạn không có quyền thực hiện thao tác này.');
