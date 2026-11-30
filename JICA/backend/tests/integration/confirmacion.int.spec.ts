// RF-08 Confirmación de intención · Responsable: Evelyn
// Resultados esperados escritos ANTES de ejecutar (ver Excel).
// Datos sintéticos: crea sus propios inversionistas y oportunidad, y los borra al final.
import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('RF-08 Confirmación (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const emails = ['qa.rf08.a@jica.test', 'qa.rf08.b@jica.test'];
  const negocio = 'QA RF08 Disponible';
  let invA: string;
  let invB: string;
  let oppId: string;

  async function limpiar() {
    const ids = (
      await prisma.investmentOpportunity.findMany({ where: { businessName: negocio }, select: { id: true } })
    ).map((o) => o.id);
    await prisma.investment.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.investmentIntent.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.investmentSimulation.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.investmentOpportunity.deleteMany({ where: { id: { in: ids } } });
    await prisma.investor.deleteMany({ where: { user: { email: { in: emails } } } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
  }

  async function crearInversionista(email: string) {
    const u = await prisma.user.create({
      data: {
        email, password: 'no-se-usa', firstName: 'Qa', lastName: 'Rf08', role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    return u.investor!.id;
  }

  async function simular(investorId: string, monto: number) {
    const r = await request(app.getHttpServer())
      .post(`/api/v1/opportunities/${oppId}/simulations`)
      .set('x-investor-id', investorId)
      .send({ investmentAmount: monto });
    return r.body.simulationId as string;
  }

  const confirmar = (simId: string, investorId: string) =>
    request(app.getHttpServer())
      .post(`/api/v1/simulations/${simId}/confirm`)
      .set('x-investor-id', investorId);

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true, forbidNonWhitelisted: true, transform: true,
      transformOptions: { enableImplicitConversion: true },
    }));
    await app.init();
    prisma = app.get(PrismaService);

    await limpiar();
    invA = await crearInversionista(emails[0]);
    invB = await crearInversionista(emails[1]);
    const opp = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF08', description: 'Oportunidad sintética', businessName: negocio,
        category: 'Gastronomía', location: 'Local', targetAmount: 20000, currentAmount: 5000,
        minAmount: 500, riskLevel: 'low', estimatedReturn: 12, status: 'available',
      },
    });
    oppId = opp.id;
  });

  afterAll(async () => {
    await limpiar();
    await app.close();
  });

  describe('CP-RF08-01: confirmación válida con efecto de lado', () => {
    let res: { status: number; body: any };
    beforeAll(async () => {
      res = await confirmar(await simular(invA, 1000), invA);
    });

    it('responde 201 con estado CONFIRMED', () => {
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('CONFIRMED');
    });

    it('registra 1 intención confirmada por 1000', async () => {
      const intents = await prisma.investmentIntent.findMany({ where: { opportunityId: oppId, investorId: invA } });
      expect(intents).toHaveLength(1);
      expect(Number(intents[0].amount)).toBe(1000);
    });

    it('actualiza currentAmount de 5000 a 6000', async () => {
      const opp = await prisma.investmentOpportunity.findUnique({ where: { id: oppId } });
      expect(Number(opp!.currentAmount)).toBe(6000);
    });
  });

  it('CP-RF08-03: simulación inexistente -> 404 sin crear intención', async () => {
    const antes = await prisma.investmentIntent.count();
    const res = await confirmar('00000000-0000-4000-8000-000000000000', invA);
    expect(res.status).toBe(404);
    expect(await prisma.investmentIntent.count()).toBe(antes);
  });

  it('CP-RF08-04: simulación ajena -> 403 o 404, sin intención para B', async () => {
    const res = await confirmar(await simular(invA, 800), invB);
    expect([403, 404]).toContain(res.status);
    expect(await prisma.investmentIntent.count({ where: { investorId: invB } })).toBe(0);
  });
});