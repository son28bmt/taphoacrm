export function requestScope(actor) {
  if (actor?.roleCode==='ADMIN') return {};
  if (actor?.roleCode==='SALE' && actor.id) return {ownerId:actor.id};
  throw new Error('Thiếu phạm vi truy cập CRM.');
}

export const assignedCustomerScope=id=>({OR:[{ownerId:id},{ownerId:null,requests:{some:{ownerId:id}}}]});
