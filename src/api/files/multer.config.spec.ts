import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { memoryStorage } from 'multer';
import { vi } from 'vitest';

const DEFAULT_CAP = 95 * 1024 * 1024;

// Cấu hình đọc env lúc nạp module nên mỗi ca phải nạp lại module.
const loadMulterOptions = async (
  env: Record<string, string | undefined>,
): Promise<MulterOptions> => {
  const original = {
    image: process.env.UPLOAD_MAX_IMAGE_SIZE,
    document: process.env.UPLOAD_MAX_DOCUMENT_SIZE,
  };
  restoreEnv('UPLOAD_MAX_IMAGE_SIZE', env.image);
  restoreEnv('UPLOAD_MAX_DOCUMENT_SIZE', env.document);
  vi.resetModules();
  try {
    return (await import('./multer.config.js')).multerOptions;
  } finally {
    restoreEnv('UPLOAD_MAX_IMAGE_SIZE', original.image);
    restoreEnv('UPLOAD_MAX_DOCUMENT_SIZE', original.document);
  }
};

const restoreEnv = (name: string, value: string | undefined) => {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
};

describe('multerOptions', () => {
  it('streams the upload to disk instead of buffering it in memory', async () => {
    const options = await loadMulterOptions({});

    expect(options.storage).toBeDefined();
    expect(options.storage).not.toBeInstanceOf(
      Object.getPrototypeOf(memoryStorage()).constructor,
    );
  });

  it('accepts one file per request', async () => {
    const options = await loadMulterOptions({});

    expect(options.limits).toMatchObject({ files: 1 });
  });

  it('decodes file names as utf8 to keep Vietnamese diacritics', async () => {
    const options = await loadMulterOptions({});

    expect(options.defParamCharset).toBe('utf8');
  });

  it('defaults the coarse size ceiling to 95MB', async () => {
    const options = await loadMulterOptions({});

    expect(options.limits).toMatchObject({ fileSize: DEFAULT_CAP });
  });

  it('uses the larger of the image and document caps', async () => {
    const documentLarger = await loadMulterOptions({
      image: '1000',
      document: '5000',
    });
    const imageLarger = await loadMulterOptions({
      image: '9000',
      document: '2000',
    });

    expect(documentLarger.limits).toMatchObject({ fileSize: 5000 });
    expect(imageLarger.limits).toMatchObject({ fileSize: 9000 });
  });
});
