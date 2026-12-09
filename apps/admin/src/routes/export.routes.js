import { Router } from 'express';
import { excel } from '../controllers/export.controller.js';
import { adminOnly } from '../../../../shared/middleware/authorize.js';
import { authenticate } from '../../../../shared/middleware/authenticate.js';

export const exportRoutes=Router();
exportRoutes.get('/yeu-cau/xuat.xlsx',authenticate,adminOnly,excel);
