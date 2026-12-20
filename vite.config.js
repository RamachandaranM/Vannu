import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server:{
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: {
      // backend/ hosts the ASP.NET API opened in Visual Studio — its .vs/FileContentIndex
      // merges + bin/obj churn are locked by VS and crashed the SPA watcher with EBUSY.
      // Don't watch the API tree from the dev server.
      ignored: ['**/backend/**']
    }
  },
  preview:{
    host: '127.0.0.1',
    port: 4173,
    strictPort: true
  }
})
