import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? '';
const isUserOrOrgPagesRepo = repositoryName.toLowerCase().endsWith('.github.io');

const basePath =
  process.env.GITHUB_ACTIONS && repositoryName
    ? isUserOrOrgPagesRepo
      ? '/'
      : `/${repositoryName}/`
    : '/';

export default defineConfig({
  plugins: [react()],
  base: basePath
});
