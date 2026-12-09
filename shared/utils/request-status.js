export const statuses = {
  NEW:'Mới tiếp nhận',
  WORKING:'Đang tư vấn',
  QUOTED:'Đã gửi báo giá',
  WON:'Đã chốt đơn',
  LOST:'Mất khách / Hủy'
};
export const activeStatuses=['NEW','WORKING','QUOTED'];

export const requestKinds = {CONTACT:'Liên hệ',CONSULT:'Tư vấn',QUOTE:'Báo giá',CAREER:'Ứng tuyển'};

export function nextStatuses(status,role) {
  if (status==='NEW') return ['WORKING','LOST'];
  if (status==='WORKING') return ['QUOTED','WON','LOST'];
  if (status==='QUOTED') return ['WORKING','WON','LOST'];
  if (['WON','LOST'].includes(status) && role==='ADMIN') return ['WORKING'];
  return [];
}
