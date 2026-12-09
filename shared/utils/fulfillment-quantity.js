export const fulfillmentQuantity=line=>line.baseQuantity.plus(line.retryQuantity??0);

export function tripCapacity(line,retries,retryOfId) {
  const linked=retries.flatMap(stop=>stop.lines.filter(entry=>entry.orderLineId===line.id));
  if (!retryOfId) {
    return linked.reduce((free,entry)=>free.plus(entry.quantity),line.baseQuantity.minus(line.issuedQuantity).minus(line.allocatedQuantity));
  }
  return retries.filter(stop=>stop.retryOfId===retryOfId).flatMap(stop=>stop.lines)
    .filter(entry=>entry.orderLineId===line.id)
    .reduce((free,entry)=>free.minus(entry.quantity),line.retryAllowance);
}
