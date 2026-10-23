import {handle as apiController} from '../controllers/apiController.js';
import type { ZeroTrustGateResult } from '../middleware/zeroTrustGate.js';
export const handle = (request: Request, gate?: ZeroTrustGateResult) => apiController(request, gate);

