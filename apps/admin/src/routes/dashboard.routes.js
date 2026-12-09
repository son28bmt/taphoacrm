import { Router } from 'express';
import { showDashboard } from '../controllers/dashboard.controller.js';
import { authenticate } from '../../../../shared/middleware/authenticate.js';

export const dashboardRoutes=Router();
dashboardRoutes.get('/',authenticate,showDashboard);
