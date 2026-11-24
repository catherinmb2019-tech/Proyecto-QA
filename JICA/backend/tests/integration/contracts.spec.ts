// backend/tests/integration/contracts.spec.ts
// CP-RNF05-01 · Contratos de respuestas exitosas frontend-backend (Contrato · Integración)
//
// Resultado esperado (definido antes de ejecutar):
//   Las respuestas exitosas del listado de oportunidades, el detalle financiero, la simulación y la
//   confirmación cumplen los tipos que declara el frontend, sin campos obligatorios faltantes ni
//   tipos incompatibles:
//   - listado        -> OpportunitySummaryResponse[]            (frontend/src/features/investments/types/investment.types.ts)
//   - detalle        -> OpportunityFinancialDetailResponse      (mismo archivo)
//   - simulación     -> SimulationResponse                      (frontend/src/features/simulation/types.ts)
//   - confirmación   -> ConfirmSimulationResponse               (mismo archivo)
//
// Nota de método: el frontend NO valida las respuestas en tiempo de ejecución (solo declara tipos
// de TypeScript), así que no hay esquemas que importar. Los esquemas de esta prueba reproducen a
// mano, campo por campo, esas interfaces. Si el frontend cambia sus tipos, hay que actualizarlos aquí.
// Los campos extra en la respuesta no se consideran incumplimiento (el frontend los ignora).
//
// CP-RNF05-02 · Contratos de respuestas de error del backend (Contrato · Integración)
//
// Resultado esperado (definido antes de ejecutar):
//   Cada solicitud que provoca un error devuelve el código HTTP esperado (400, 401 o 404) y un cuerpo
//   JSON que el frontend puede interpretar según ApiErrorResponse (frontend/src/types/api.types.ts):
//   - statusCode, si viene, es un número igual al código HTTP;
//   - message viene y no está vacío (texto o arreglo de textos), para que el frontend pueda mostrarlo;
//   - error, si viene, es un texto.
//   El código 403 no se evalúa: ningún endpoint implementado lo devuelve (ver DEF-02).
//   Esta prueba verifica la estructura del error, no que el mensaje sea informativo (ver DEF-01).

import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

// ---------- Reglas y esquemas (reproducen las interfaces del frontend) ----------

type Regla = { tipo: string; ok: (v: unknown) => boolean; opcional?: boolean };
type Esquema = Record<string, Regla>;

const esNumero = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const esFecha = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

const texto: Regla = { tipo: 'string', ok: (v) => typeof v === 'string' };
const textoOpcional: Regla = { tipo: 'string (opcional)', ok: (v) => typeof v === 'string', opcional: true };
const numero: Regla = { tipo: 'number', ok: esNumero };
const numeroONulo: Regla = { tipo: 'number | null', ok: (v) => v === null || esNumero(v) };
const fecha: Regla = { tipo: 'string (fecha ISO)', ok: esFecha };
const fechaONula: Regla = { tipo: 'string (fecha ISO) | null', ok: (v) => v === null || esFecha(v) };
const unoDe = (valores: string[]): Regla => ({
  tipo: valores.map((x) => `'${x}'`).join(' | '),
  ok: (v) => typeof v === 'string' && valores.includes(v),
});

// OpportunitySummaryResponse
const esquemaResumen: Esquema = {
  opportunityId: texto,
  title: texto,
  businessName: texto,
  category: texto,
  location: texto,
  targetAmount: numero,
  currentAmount: numero,
  minAmount: numero,
  riskLevel: unoDe(['low', 'medium', 'high']),
  estimatedReturn: numero,
  status: unoDe(['available', 'reserved', 'closed']),
};

// OpportunityFinancialDetailResponse (extiende el resumen). financialMetrics se valida aparte.
const esquemaDetalle: Esquema = {
  ...esquemaResumen,
  description: texto,
  riskSummary: textoOpcional,
};

// FinancialMetricResponse
const esquemaMetrica: Esquema = {
  month: texto,
  revenue: numero,
  grossMargin: numero,
  operatingMargin: numero,
  customerCount: numeroONulo,
  averageTicket: numeroONulo,
};

// SimulationResponse
const esquemaSimulacion: Esquema = {
  simulationId: texto,
  opportunityId: texto,
  investorId: texto,
  investmentAmount: numero,
  totalReturn: numero,
  estimatedProfit: numero,
  roiUsed: numero,
  riskLevel: texto,
  simulatedAt: fecha,
};

// ConfirmSimulationResponse
const esquemaConfirmacion: Esquema = {
  intentId: texto,
  simulationId: texto,
  opportunityId: texto,
  investorId: texto,
  amount: numero,
  expectedReturn: numero,
  status: texto,
  confirmedAt: fechaONula,
  message: textoOpcional,
};

function validar(valor: unknown, esquema: Esquema): string[] {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
    return ['la respuesta no es un objeto'];
  }
  const obj = valor as Record<string, unknown>;
  const errores: string[] = [];

  // unwrapApiData (frontend) trata como envoltorio cualquier objeto con un campo "data"
  if ('data' in obj) {
    errores.push("tiene un campo 'data': unwrapApiData lo trataría como envoltorio");
  }

  for (const [campo, regla] of Object.entries(esquema)) {
    if (!(campo in obj) || obj[campo] === undefined) {
      if (!regla.opcional) {
        errores.push(`${campo}: falta (obligatorio, se esperaba ${regla.tipo})`);
      }
      continue;
    }
    if (!regla.ok(obj[campo])) {
      errores.push(`${campo}: se esperaba ${regla.tipo}, llegó ${JSON.stringify(obj[campo])}`);
    }
  }
  return errores;
}

function validarDetalle(valor: unknown): string[] {
  const errores = validar(valor, esquemaDetalle);
  const metricas = (valor as { financialMetrics?: unknown } | null)?.financialMetrics;
  if (!Array.isArray(metricas)) {
    errores.push('financialMetrics: falta o no es un arreglo (obligatorio)');
  } else {
    metricas.forEach((m, i) => {
      for (const e of validar(m, esquemaMetrica)) {
        errores.push(`financialMetrics[${i}].${e}`);
      }
    });
  }
  return errores;
}

// ApiErrorResponse (frontend): { statusCode?: number; message?: string | string[]; error?: string }
type Respuesta = { status: number; headers: Record<string, string | undefined>; body: unknown };

function validarError(res: Respuesta, codigoEsperado: number): string[] {
  const errores: string[] = [];

  if (res.status !== codigoEsperado) {
    errores.push(`código HTTP: se esperaba ${codigoEsperado}, llegó ${res.status}`);
  }

  const tipo = String(res.headers['content-type'] ?? '');
  if (!/application\/json/i.test(tipo)) {
    errores.push(`content-type: se esperaba application/json, llegó "${tipo}"`);
  }

  if (typeof res.body !== 'object' || res.body === null || Array.isArray(res.body)) {
    errores.push('el cuerpo no es un objeto JSON');
    return errores;
  }
  const cuerpo = res.body as Record<string, unknown>;

  if ('statusCode' in cuerpo) {
    if (!esNumero(cuerpo.statusCode)) {
      errores.push(`statusCode: se esperaba number, llegó ${JSON.stringify(cuerpo.statusCode)}`);
    } else if (cuerpo.statusCode !== res.status) {
      errores.push(`statusCode: ${cuerpo.statusCode} no coincide con el código HTTP ${res.status}`);
    }
  }

  const mensaje = cuerpo.message;
  const mensajeValido =
    (typeof mensaje === 'string' && mensaje.trim().length > 0) ||
    (Array.isArray(mensaje) &&
      mensaje.length > 0 &&
      mensaje.every((m) => typeof m === 'string' && m.trim().length > 0));
  if (!mensajeValido) {
    errores.push(`message: se esperaba un texto o arreglo de textos no vacío, llegó ${JSON.stringify(mensaje)}`);
  }

  if ('error' in cuerpo && typeof cuerpo.error !== 'string') {
    errores.push(`error: se esperaba string, llegó ${JSON.stringify(cuerpo.error)}`);
  }

  return errores;
}

// ---------- Prueba ----------

describe('Contratos de respuestas exitosas frontend-backend (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  // Datos sintéticos, propios de la prueba. No dependen del seed.
  const testEmail = 'qa.rnf05.01@jica.test';
  const nombreNegocio = 'QA RNF05 Negocio';
  let investorId: string;
  let opportunityId: string;

  async function limpiar() {
    const opps = await prisma.investmentOpportunity.findMany({
      where: { businessName: nombreNegocio },
      select: { id: true },
    });
    const oppIds = opps.map((o) => o.id);
    await prisma.investmentIntent.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.investmentSimulation.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.businessFinancialMetric.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.investmentOpportunity.deleteMany({ where: { id: { in: oppIds } } });
    await prisma.investor.deleteMany({ where: { user: { email: testEmail } } });
    await prisma.user.deleteMany({ where: { email: testEmail } });
  }

  async function crearSimulacion() {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/opportunities/${opportunityId}/simulations`)
      .set('x-investor-id', investorId)
      .send({ investmentAmount: 1000 });
    return res;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    // Misma configuración que main.ts
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);

    // Limpieza previa por si una corrida anterior quedó a medias
    await limpiar();

    const user = await prisma.user.create({
      data: {
        email: testEmail,
        password: 'no-se-usa-en-esta-prueba',
        firstName: 'Qa',
        lastName: 'Contrato',
        role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    investorId = user.investor!.id;

    const opportunity = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RNF05 Oportunidad',
        description: 'Oportunidad sintética para pruebas de contrato',
        businessName: nombreNegocio,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 12000,
        currentAmount: 3000,
        minAmount: 500,
        riskLevel: 'medium',
        estimatedReturn: 10,
        status: 'available',
        metrics: {
          create: [
            // Métrica con campos opcionales en null (el contrato los admite)
            {
              month: '2026-01',
              revenue: 1000,
              grossMargin: 50,
              operatingMargin: 10,
              customerCount: null,
              averageTicket: null,
            },
            // Métrica completa
            {
              month: '2026-02',
              revenue: 1200,
              grossMargin: 52,
              operatingMargin: 12,
              customerCount: 120,
              averageTicket: 10,
            },
          ],
        },
      },
    });
    opportunityId = opportunity.id;
  });

  afterAll(async () => {
    await limpiar();
    await app.close();
  });

  describe('CP-RNF05-01: respuestas exitosas conformes', () => {
    it('GET /opportunities -> cada elemento cumple OpportunitySummaryResponse', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/opportunities')
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(
        res.body.some((o: { opportunityId: string }) => o.opportunityId === opportunityId),
      ).toBe(true);

      const incumplimientos = res.body
        .map((o: { opportunityId?: string }, i: number) => ({
          posicion: i,
          opportunityId: o?.opportunityId,
          errores: validar(o, esquemaResumen),
        }))
        .filter((x: { errores: string[] }) => x.errores.length > 0);

      expect(incumplimientos).toEqual([]);
    });

    it('GET /opportunities/:id/financial-detail -> cumple OpportunityFinancialDetailResponse', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/opportunities/${opportunityId}/financial-detail`)
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(res.body.financialMetrics).toHaveLength(2);
      expect(validarDetalle(res.body)).toEqual([]);
    });

    it('POST /opportunities/:id/simulations -> cumple SimulationResponse', async () => {
      const res = await crearSimulacion();

      expect(res.status).toBe(201);
      expect(validar(res.body, esquemaSimulacion)).toEqual([]);
    });

    it('POST /simulations/:id/confirm -> cumple ConfirmSimulationResponse', async () => {
      const simulacion = await crearSimulacion();
      expect(simulacion.status).toBe(201);

      const res = await request(app.getHttpServer())
        .post(`/api/v1/simulations/${simulacion.body.simulationId}/confirm`)
        .set('x-investor-id', investorId);

      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      expect(validar(res.body, esquemaConfirmacion)).toEqual([]);
    });
  });

  describe('CP-RNF05-02: respuestas de error conformes', () => {
    const casos: Array<[string, number, () => Promise<Respuesta>]> = [
      [
        'a) validación: login con cuerpo vacío',
        400,
        async () => {
          const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({});
          return res;
        },
      ],
      [
        'b) negocio: registro con correo ya registrado',
        400,
        async () => {
          const res = await request(app.getHttpServer())
            .post('/api/v1/auth/register')
            .send({ email: testEmail, password: 'Prueba1234', firstName: 'Qa', lastName: 'Duplicado' });
          return res;
        },
      ],
      [
        'c) negocio: simulación con monto menor al mínimo',
        400,
        async () => {
          const res = await request(app.getHttpServer())
            .post(`/api/v1/opportunities/${opportunityId}/simulations`)
            .set('x-investor-id', investorId)
            .send({ investmentAmount: 100 });
          return res;
        },
      ],
      [
        'd) login con credenciales incorrectas',
        401,
        async () => {
          const res = await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .send({ email: 'no.existe.rnf05@jica.test', password: 'ClaveIncorrecta1' });
          return res;
        },
      ],
      [
        'e) listado sin identificación de inversionista',
        401,
        async () => {
          const res = await request(app.getHttpServer()).get('/api/v1/opportunities');
          return res;
        },
      ],
      [
        'f) detalle de oportunidad inexistente',
        404,
        async () => {
          const res = await request(app.getHttpServer())
            .get(`/api/v1/opportunities/${randomUUID()}`)
            .set('x-investor-id', investorId);
          return res;
        },
      ],
      [
        'g) detalle financiero de oportunidad inexistente',
        404,
        async () => {
          const res = await request(app.getHttpServer())
            .get(`/api/v1/opportunities/${randomUUID()}/financial-detail`)
            .set('x-investor-id', investorId);
          return res;
        },
      ],
      [
        'h) confirmación de simulación inexistente',
        404,
        async () => {
          const res = await request(app.getHttpServer())
            .post(`/api/v1/simulations/${randomUUID()}/confirm`)
            .set('x-investor-id', investorId);
          return res;
        },
      ],
    ];

    it.each(casos)('%s -> %i con el contrato de errores', async (_nombre, esperado, ejecutar) => {
      const res = await ejecutar();
      expect(validarError(res, esperado)).toEqual([]);
    });

    it.todo('403: no aplica. Ningún endpoint implementado devuelve 403 (el rol incorrecto produce 500, ver DEF-02)');
  });
});