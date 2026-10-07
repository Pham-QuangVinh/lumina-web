import {migrate} from '../src/models/migrate';
import {pool} from '../src/models/database';
try {await migrate();} catch(e:any){console.error(e.message);process.exitCode=1;} finally {await pool.end();}
