/**
 * Conventional Commits, scoped to the platform's workspaces and modules so the
 * history reads as a changelog: `feat(identity): ...`, `test(api): ...`.
 */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      1,
      'always',
      [
        'api',
        'web',
        'worker',
        'engine',
        'contracts',
        'config',
        'db',
        'identity',
        'organizations',
        'users',
        'products',
        'simulations',
        'portfolios',
        'risk',
        'reporting',
        'audit',
        'notifications',
        'infra',
        'ci',
        'docs',
        'adr',
        'architecture',
        'security',
        'testing',
        'repo',
        'deps',
        'release',
      ],
    ],
    'body-max-line-length': [0],
  },
};
