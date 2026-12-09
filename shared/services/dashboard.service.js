import { z } from 'zod';
import { dateRange } from '../utils/dates.js';
import { requestScope } from '../utils/request-scope.js';
import { parse,text } from '../utils/validation.js';
import { activeStatuses,statuses } from '../utils/request-status.js';
import { followUpFilter } from '../utils/request-filters.js';

export async function dashboard(db,actor,query) {
  const filter=parse(z.object({from:text(10).optional(),to:text(10).optional()}),query);
  const scope=requestScope(actor);
  const where={...scope,createdAt:dateRange(filter.from,filter.to)};
  const [grouped,customers,today,overdue,unassigned]=await db.$transaction([
    db.request.groupBy({by:['status','ownerId'],where,_count:{_all:true}}),
    db.customer.count({where:{requests:{some:where}}}),
    db.request.count({where:{AND:[scope,followUpFilter('today')]}}),
    db.request.count({where:{AND:[scope,followUpFilter('overdue')]}}),
    db.request.count({where:{AND:[scope,{ownerId:null,status:{in:activeStatuses}}]}})
  ],{isolationLevel:'RepeatableRead'});
  const counts=Object.fromEntries(Object.keys(statuses).map(status=>[status,0]));
  const owners=new Map();
  for (const row of grouped) {
    const count=row._count._all;
    counts[row.status]+=count;
    if (!owners.has(row.ownerId)) owners.set(row.ownerId,{total:0,won:0});
    const owner=owners.get(row.ownerId);
    owner.total+=count;
    if (row.status==='WON') owner.won+=count;
  }
  const recorded={id:{in:[...owners.keys()].filter(Boolean)}};
  const people=await db.user.findMany({where:actor.roleCode==='ADMIN'?{}:recorded,
    select:{id:true,name:true,active:true}});
  const staffMembers=people.map(person=>({...person,stats:owners.get(person.id)??{total:0,won:0}}));
  if (owners.has(null)) staffMembers.push({id:null,name:'Chưa phân công',active:true,stats:owners.get(null)});
  const staff=staffMembers.map(({stats,...person})=>({...person,...stats,
    conversion:stats.total?stats.won/stats.total:null})).sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'vi'));
  const total=Object.values(counts).reduce((sum,value)=>sum+value,0);
  return {filter,counts,total,customers,workload:{today,overdue,unassigned},conversion:total?counts.WON/total:null,staff};
}

