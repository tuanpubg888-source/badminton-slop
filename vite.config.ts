import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ mode }) => {
  const useHttps = mode === 'https';
  return {
    base: './',
    plugins: useHttps ? [react(), basicSsl()] : [react()],
    server: {
      host: true,
      port: 5173,
    },
    build: {
      target: 'safari15',
      sourcemap: false,
    },
  };
});
