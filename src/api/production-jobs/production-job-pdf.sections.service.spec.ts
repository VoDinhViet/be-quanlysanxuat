import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { mkdir, mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { vi, type Mock } from 'vitest';

import { formatQuantity } from '../../common/utils/vnd.js';
import { DRIZZLE } from '../../database/database.module.js';
import { ProductionJobBomItemType } from '../../database/schemas/index.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { ProductionJobPdfService } from './production-job-pdf.service.js';

const chain = (result: unknown): object => chainable(result) as object;

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

// Chỉ phần dựng ngữ cảnh PDF. Các join của truy vấn Job, thứ tự công đoạn/vật tư và việc chọn log
// `CREATED` của đúng Job nằm trong SQL nên cần DB; bản vẽ HTML thật do `PdfRendererService`.

const jobId = 'job-1';

const storedJob = (overrides: Record<string, unknown> = {}) => ({
  code: '26-LSX00001-001',
  quantity: 1234.5,
  itemRevision: 'B' as string | null,
  productionOrderNote: 'Ghi chú của LSX' as string | null,
  buyerPoNo: 'PO-KH-77' as string | null,
  // 22:30 UTC ngày 05/12 đã là 06/12 theo giờ Việt Nam.
  orderDate: new Date('2026-12-05T22:30:00Z'),
  dueDate: new Date('2026-12-20T03:00:00Z') as Date | null,
  customerName: 'Công ty Khách' as string | null,
  itemCode: 'TP-1',
  itemName: 'Thành phẩm 1',
  unitName: 'Bộ' as string | null,
  imageStorageKey: null as string | null,
  imageMimetype: null as string | null,
  ...overrides,
});

const jobOperation = (overrides: Record<string, unknown> = {}) => ({
  id: 'jo-1',
  productionJobBomItemId: 'node-a',
  operationId: 'op-cut',
  code: 'CAT',
  name: 'Cắt',
  sortOrder: 0,
  dueDate: null as Date | null,
  completedDate: null as Date | null,
  ...overrides,
});

const jobBomItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'node-a',
  parentId: null as string | null,
  itemType: ProductionJobBomItemType.COMPONENT,
  code: 'CT-A',
  name: 'Chi tiết A',
  quantity: 2,
  plannedQuantity: 20,
  sortOrder: 0,
  level: 1,
  ...overrides,
});

type StoredData = {
  job?: unknown;
  notes?: unknown[];
  operations?: unknown[];
  bomItems?: unknown[];
  materials?: unknown[];
  creationLog?: unknown;
};

type Stage = {
  stt: number;
  stage_name: string;
  due_date: string;
  completed_date: string;
  status: string;
};

type OutlineRow = {
  stt: string;
  code: string;
  name: string;
  quantity_per_set: string;
  quantity_per_order: string;
  stage_chain: string;
};

describe('ProductionJobPdfService (stages and BOM outline)', () => {
  let service: ProductionJobPdfService;
  let selectMock: Mock;
  let findCreationLog: Mock;
  let renderPdf: Mock;
  let uploadDir: string;
  let tempRoot: string;

  // Thứ tự select trùng thứ tự service gọi: Job, ghi chú, công đoạn, node BOM, vật tư.
  const store = ({
    job = storedJob(),
    notes = [],
    operations = [],
    bomItems = [],
    materials = [],
    creationLog = undefined,
  }: StoredData = {}) => {
    const queue = [
      [job].filter(Boolean),
      notes,
      operations,
      bomItems,
      materials,
    ];
    selectMock.mockImplementation(() => chain(queue.shift()));
    findCreationLog.mockResolvedValue(creationLog);
  };

  const renderedContext = async () => {
    await service.exportProductionJobPdf(jobId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  const renderedStages = async () =>
    (await renderedContext()).stages as Stage[];

  const renderedOutline = async () =>
    (await renderedContext()).bom_items as OutlineRow[];

  beforeAll(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'production-job-pdf-'));
    uploadDir = join(tempRoot, 'uploads');
    await mkdir(uploadDir);
  });

  afterAll(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    selectMock = vi.fn();
    findCreationLog = vi.fn();
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobPdfService,
        {
          provide: DRIZZLE,
          useValue: {
            select: selectMock,
            query: { productionJobLogs: { findFirst: findCreationLog } },
          },
        },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
        {
          provide: ConfigService,
          useValue: { getOrThrow: vi.fn(() => uploadDir) },
        },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobPdfService);
    store();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('stages', () => {
    const day = (isoDate: string) => new Date(`${isoDate}T03:00:00Z`);

    it('groups operations of different nodes by operation id and uppercases the name', async () => {
      store({
        operations: [
          jobOperation({ id: 'jo-1', productionJobBomItemId: 'node-a' }),
          jobOperation({ id: 'jo-2', productionJobBomItemId: 'node-b' }),
          jobOperation({
            id: 'jo-3',
            operationId: 'op-weld',
            name: 'Hàn',
            productionJobBomItemId: 'node-a',
          }),
        ],
      });

      const stages = await renderedStages();

      expect(stages.map((stage) => stage.stage_name)).toEqual(['CẮT', 'HÀN']);
    });

    it('groups by the trimmed lowercase code when the operation id is empty', async () => {
      store({
        operations: [
          jobOperation({ id: 'jo-1', operationId: '', code: ' Cat ' }),
          jobOperation({ id: 'jo-2', operationId: '', code: 'cat' }),
        ],
      });

      const stages = await renderedStages();

      expect(stages).toHaveLength(1);
    });

    it('groups by name when both operation id and code are empty', async () => {
      store({
        operations: [
          jobOperation({ id: 'jo-1', operationId: '', code: '', name: 'Sơn' }),
          jobOperation({ id: 'jo-2', operationId: '', code: '', name: 'sơn ' }),
        ],
      });

      const stages = await renderedStages();

      expect(stages).toHaveLength(1);
    });

    it('takes the latest due date of the group', async () => {
      store({
        operations: [
          jobOperation({ id: 'jo-1', dueDate: day('2026-12-10') }),
          jobOperation({ id: 'jo-2', dueDate: day('2026-12-12') }),
          jobOperation({ id: 'jo-3', dueDate: null }),
        ],
      });

      const [stage] = await renderedStages();

      expect(stage.due_date).toBe('12/12/2026');
    });

    it('shows the latest completed date and Hoàn thành only when every operation of the group is done', async () => {
      store({
        operations: [
          jobOperation({ id: 'jo-1', completedDate: day('2026-12-10') }),
          jobOperation({ id: 'jo-2', completedDate: day('2026-12-12') }),
        ],
      });

      const [stage] = await renderedStages();

      expect(stage).toMatchObject({
        completed_date: '12/12/2026',
        status: 'Hoàn thành',
      });
    });

    it('leaves the completed date and status blank while one operation of the group is open', async () => {
      store({
        operations: [
          jobOperation({ id: 'jo-1', completedDate: day('2026-12-10') }),
          jobOperation({ id: 'jo-2', completedDate: null }),
        ],
      });

      const [stage] = await renderedStages();

      expect(stage).toMatchObject({ completed_date: '', status: '' });
    });

    it('sorts by due date, an operation without a due date last, and numbers from 1', async () => {
      store({
        operations: [
          jobOperation({
            id: 'jo-1',
            operationId: 'op-none',
            name: 'Không hạn',
            dueDate: null,
          }),
          jobOperation({
            id: 'jo-2',
            operationId: 'op-late',
            name: 'Muộn',
            dueDate: day('2026-12-20'),
          }),
          jobOperation({
            id: 'jo-3',
            operationId: 'op-early',
            name: 'Sớm',
            dueDate: day('2026-12-05'),
          }),
        ],
      });

      const stages = await renderedStages();

      expect(stages.map((stage) => [stage.stt, stage.stage_name])).toEqual([
        [1, 'SỚM'],
        [2, 'MUỘN'],
        [3, 'KHÔNG HẠN'],
      ]);
    });

    it('puts the deepest node first on equal due dates, then the lower sort order', async () => {
      const sameDay = day('2026-12-10');
      store({
        bomItems: [
          jobBomItem({ id: 'node-shallow', level: 1 }),
          jobBomItem({ id: 'node-deep', level: 3 }),
        ],
        operations: [
          jobOperation({
            id: 'jo-1',
            operationId: 'op-shallow-late',
            name: 'Nông sau',
            productionJobBomItemId: 'node-shallow',
            dueDate: sameDay,
            sortOrder: 5,
          }),
          jobOperation({
            id: 'jo-2',
            operationId: 'op-shallow-early',
            name: 'Nông trước',
            productionJobBomItemId: 'node-shallow',
            dueDate: sameDay,
            sortOrder: 1,
          }),
          jobOperation({
            id: 'jo-3',
            operationId: 'op-deep',
            name: 'Sâu',
            productionJobBomItemId: 'node-deep',
            dueDate: sameDay,
            sortOrder: 9,
          }),
        ],
      });

      const stages = await renderedStages();

      expect(stages.map((stage) => stage.stage_name)).toEqual([
        'SÂU',
        'NÔNG TRƯỚC',
        'NÔNG SAU',
      ]);
    });

    it('treats an operation whose node is unknown as level 0', async () => {
      const sameDay = day('2026-12-10');
      store({
        bomItems: [jobBomItem({ id: 'node-a', level: 1 })],
        operations: [
          jobOperation({
            id: 'jo-1',
            operationId: 'op-orphan',
            name: 'Mồ côi',
            productionJobBomItemId: 'node-missing',
            dueDate: sameDay,
          }),
          jobOperation({
            id: 'jo-2',
            operationId: 'op-known',
            name: 'Có node',
            productionJobBomItemId: 'node-a',
            dueDate: sameDay,
          }),
        ],
      });

      const stages = await renderedStages();

      expect(stages.map((stage) => stage.stage_name)).toEqual([
        'CÓ NODE',
        'MỒ CÔI',
      ]);
    });
  });

  describe('BOM outline', () => {
    it('opens with the finished product as row 1 with quantity 1 per set and the job quantity', async () => {
      const [firstRow] = await renderedOutline();

      expect(firstRow).toEqual({
        stt: '1',
        code: 'TP-1',
        name: 'Thành phẩm 1',
        quantity_per_set: formatQuantity(1),
        quantity_per_order: formatQuantity(1234.5),
        stage_chain: '',
      });
    });

    it('takes the stage chain of row 1 from the FG node and leaves the FG node out of the rows', async () => {
      store({
        bomItems: [
          jobBomItem({
            id: 'node-fg',
            itemType: ProductionJobBomItemType.FG,
            code: 'TP-1',
          }),
        ],
        operations: [
          jobOperation({
            id: 'jo-1',
            productionJobBomItemId: 'node-fg',
            name: 'Lắp ráp',
          }),
          jobOperation({
            id: 'jo-2',
            productionJobBomItemId: 'node-fg',
            name: 'Đóng gói',
          }),
        ],
      });

      const outline = await renderedOutline();

      expect(outline).toHaveLength(1);
      expect(outline[0].stage_chain).toBe('Lắp ráp -> Đóng gói');
    });

    it('numbers roots as children of row 1 and deeper nodes by their real parent', async () => {
      store({
        bomItems: [
          jobBomItem({ id: 'node-a1', parentId: 'node-a', code: 'CT-A1' }),
          jobBomItem({ id: 'node-b', code: 'CT-B', sortOrder: 1 }),
          jobBomItem({ id: 'node-a', code: 'CT-A', sortOrder: 0 }),
        ],
      });

      const outline = await renderedOutline();

      expect(outline.map((row) => [row.stt, row.code])).toEqual([
        ['1', 'TP-1'],
        ['1.1', 'CT-A'],
        ['1.1.1', 'CT-A1'],
        ['1.2', 'CT-B'],
      ]);
    });

    it('breaks a sort order tie by node id so the numbering is stable', async () => {
      store({
        bomItems: [
          jobBomItem({ id: 'node-b', code: 'CT-B', sortOrder: 0 }),
          jobBomItem({ id: 'node-a', code: 'CT-A', sortOrder: 0 }),
        ],
      });

      const outline = await renderedOutline();

      expect(outline.map((row) => row.code)).toEqual(['TP-1', 'CT-A', 'CT-B']);
    });

    it('prints per-set and planned quantity and the stage chain in node order', async () => {
      store({
        bomItems: [
          jobBomItem({ id: 'node-a', quantity: 2, plannedQuantity: 20 }),
        ],
        operations: [
          jobOperation({
            id: 'jo-1',
            productionJobBomItemId: 'node-a',
            name: 'Cắt',
          }),
          jobOperation({
            id: 'jo-2',
            productionJobBomItemId: 'node-a',
            name: 'Hàn',
          }),
        ],
      });

      const [, componentRow] = await renderedOutline();

      expect(componentRow).toMatchObject({
        quantity_per_set: formatQuantity(2),
        quantity_per_order: formatQuantity(20),
        stage_chain: 'Cắt -> Hàn',
      });
    });

    it('prints a blank chain for a node without operations', async () => {
      store({ bomItems: [jobBomItem({ id: 'node-a' })] });

      const [, componentRow] = await renderedOutline();

      expect(componentRow.stage_chain).toBe('');
    });
  });
});
