import { createConfig } from '@fpp/config/eslint';

export default createConfig({ tsconfigRootDir: import.meta.dirname, ignores: ['scripts/**'] });
