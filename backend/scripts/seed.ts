import {migrate} from '../src/models/migrate';
import {initialize} from '../src/services/initializeService';
import {pool} from '../src/models/database';
try {await migrate();await initialize();} catch(e:any){console.error(e.message);process.exitCode=1;} finally {await pool.end();}
