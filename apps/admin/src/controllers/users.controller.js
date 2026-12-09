import { z } from 'zod';
import { createAccount,getUsers,setAccountActive } from '../../../../shared/services/users.service.js';
import { parse } from '../../../../shared/utils/validation.js';
import { operationsRoles } from '../../../../shared/services/operations.service.js';

export async function users(req,res) {
  const {db}=req.app.locals;
  const [accounts,branches]=await Promise.all([getUsers(db),db.branch.findMany({orderBy:[{name:'asc'},{id:'asc'}],
    select:{id:true,name:true,teams:{select:{id:true,name:true},orderBy:{name:'asc'}},
      warehouses:{select:{id:true,name:true},orderBy:{name:'asc'}}}
  })]);
  return res.render('admin/users',{pageTitle:'Tài khoản',users:accounts,branches,operationsRoles});
}
export async function addUser(req,res) {
  const {operationsRole,branchId,teamId,warehouseId}=req.body;
  await createAccount(req.app.locals.db,req.actor,req.body,
    operationsRole?{role:operationsRole,branchId,teamId,warehouseId}:undefined);
  res.redirect(303,'/quan-tri/tai-khoan?saved=1');
}
export async function setActive(req,res) {
  const active=parse(z.enum(['0','1']),req.body.active)==='1';
  await setAccountActive(req.app.locals.db,req.actor,req.params.id,active);
  res.redirect(303,'/quan-tri/tai-khoan?saved=1');
}
