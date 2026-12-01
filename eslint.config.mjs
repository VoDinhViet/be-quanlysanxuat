// @ts-check
import eslint from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Tên chung chung bị cấm bởi `.claude/rules/naming.md`; `item`/`items` không cấm vì bảng `items` có thật.
const GENERIC_NAME_PATTERN =
  '^(rows|row|data|result|res|list|entries|r|x|tmp)$';

export default defineConfig(
  globalIgnores(['eslint.config.mjs']),
  eslint.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      // `ignoreRestSiblings`: cho phép pattern "loại cột khỏi object trước khi spread"
      // (`const { code: _, createdAt, updatedAt, ...copyFields } = row`) — các field bị loại phải
      // được đặt tên để tách khỏi `...rest`, nhưng bản thân chúng không cần dùng tới. Dùng ở
      // `ItemsService.copyItem`/`copyBomTree`, cùng khuôn `ProductsService.copyProduct` cũ.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { ignoreRestSiblings: true },
      ],
      'prettier/prettier': ['error', { endOfLine: 'auto' }],
    },
  },
  {
    // Spec chỉ đọc metadata qua `Controller.prototype[handler]` (xem `testing.md`), không gọi hàm
    // tách khỏi `this`; từ typescript-eslint 8.74 rule này báo cả chỗ đó.
    files: ['src/**/*.spec.ts'],
    rules: {
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    // Mức `warn` để code cũ chưa đổi tên không chặn `pnpm lint`; sửa dần khi chạm file.
    // `*.export.ts` miễn trừ vì `row` ở đó đúng nghĩa là một dòng của sheet.
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.export.ts', 'src/**/*.spec.ts'],
    rules: {
      '@typescript-eslint/naming-convention': [
        'warn',
        {
          selector: ['variable', 'parameter'],
          format: null,
          custom: { regex: GENERIC_NAME_PATTERN, match: false },
        },
      ],
    },
  },
);
