import {handle as apiController} from '../controllers/apiController';
export const handle = (request: Request) => apiController(request);
