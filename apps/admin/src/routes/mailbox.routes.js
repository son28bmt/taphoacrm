import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../../../shared/middleware/authenticate.js';
import { adminOnly } from '../../../../shared/middleware/authorize.js';
import { links,pagination } from '../../../../shared/utils/pagination.js';
import { missing } from '../../../../shared/utils/http-error.js';
import { parse } from '../../../../shared/utils/validation.js';
import { listInbox,readInboxMessage } from '../services/mailbox.js';

const path='/quan-tri/hop-thu';
const messageId=z.string().regex(/^[a-zA-Z0-9_-]{1,255}$/);
const mailboxDetails=config=>({
  mailbox:config.MAILBOX_USER,
  sender:config.SMTP_HOST?config.SMTP_FROM:'',
  webmailUrl:config.MAILBOX_ORIGIN?.origin
});

export const mailboxRoutes=Router();
mailboxRoutes.get('/hop-thu',authenticate,adminOnly,async(req,res)=>{
  const {config}=req.app.locals;
  const {page}=pagination(req.query);
  let data={messages:[],hasNext:false};
  let connectionError='';
  if (config.MAILBOX_ORIGIN) {
    try { data=await listInbox(config,page); }
    catch(error) {
      if (error.status!==502) throw error;
      connectionError=error.message;
    }
  }
  return res.status(connectionError?502:200).render('admin/mailbox/inbox',{
    pageTitle:'Hộp thư',path,...mailboxDetails(config),...data,connectionError,
    pager:links(path,{},page,data.hasNext)});
});
mailboxRoutes.get('/hop-thu/:id',authenticate,adminOnly,async(req,res)=>{
  const {config}=req.app.locals;
  if (!config.MAILBOX_ORIGIN) throw missing();
  const message=await readInboxMessage(config,parse(messageId,req.params.id));
  return res.render('admin/mailbox/message',{pageTitle:'Đọc thư',path,...mailboxDetails(config),message});
});
