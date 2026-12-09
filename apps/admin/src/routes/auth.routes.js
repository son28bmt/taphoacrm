import { Router } from 'express';
import { login,loginPage,logout,passwordPage,updatePassword } from '../controllers/auth.controller.js';
import { authenticate } from '../../../../shared/middleware/authenticate.js';
import { verifyCsrf } from '../../../../shared/middleware/csrf.js';
import { limitByIp } from '../../../../shared/middleware/rate-limit.js';

export const authRoutes=Router();
authRoutes.get('/dang-nhap',loginPage);
authRoutes.post('/dang-nhap',verifyCsrf,limitByIp('login-ip',30,900),login);
authRoutes.post('/dang-xuat',authenticate,verifyCsrf,logout);
authRoutes.get('/mat-khau',authenticate,passwordPage);
authRoutes.post('/mat-khau',authenticate,verifyCsrf,updatePassword);
