import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Read the same root .env as the server, so changing PORT keeps the proxy working.
  const { PORT = '4000' } = loadEnv(mode, '..', 'PORT');
  return {
    plugins: [react()],
    server: { port: 5173, proxy: { '/api': `http://127.0.0.1:${PORT}` } },
  };
});
