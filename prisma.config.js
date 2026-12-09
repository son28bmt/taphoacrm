import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema:'prisma/schema.prisma',
  migrations:{path:process.env.QS_MIGRATIONS_DIR||'prisma/migrations'},
  datasource:{url:process.env.DATABASE_URL}
});
