import { z } from 'zod';
import { dateOnly,dateRange,todayInVietnam } from './dates.js';
import { normalizePhone } from './phone.js';
import { requestScope } from './request-scope.js';
import { parse, text, uuid } from './validation.js';
import { activeStatuses,statuses } from './request-status.js';

export function readFilters(query) {
  return parse(z.object({
    q:text(120).optional(), from:text(10).optional(), to:text(10).optional(),
    status:z.enum(['',...Object.keys(statuses)]).optional(),
    followUp:z.enum(['','today','overdue']).optional(),
    owner:z.union([z.literal(''),z.literal('unassigned'),z.literal('unassigned-active'),uuid]).optional()
  }),query);
}

export function followUpFilter(period) {
  const today=dateOnly(todayInVietnam());
  return {status:{in:activeStatuses},followUpOn:period==='today'?today:{lt:today}};
}

export function requestFilter(actor,filter) {
  const base = {createdAt:dateRange(filter.from,filter.to),status:filter.status||undefined};
  if (actor.roleCode==='ADMIN' && filter.owner) {
    base.ownerId=filter.owner.startsWith('unassigned')?null:filter.owner;
    if (filter.owner==='unassigned-active' && !filter.status) base.status={in:activeStatuses};
  }
  if (filter.q) {
    const search = filter.q.replace(/^YC-/i,'');
    base.OR = [
      {contactName:{contains:filter.q}},
      {interestName:{contains:filter.q}},
      {interestCode:{contains:filter.q}},
      {items:{some:{OR:[{sku:{contains:filter.q}},{title:{contains:filter.q}}]}}},
      {customer:{name:{contains:filter.q}}},
      {customer:{phone:{contains:normalizePhone(filter.q)||filter.q}}}
    ];
    if (uuid.safeParse(search).success) base.OR.push({id:search});
  }
  return {AND:[requestScope(actor),base,...(filter.followUp?[followUpFilter(filter.followUp)]:[])]};
}
