// CP-RF08-02 · Monto distinto al simulado · Responsable: Evelyn
// Esperado (README 3.16): si el monto confirmado no coincide con el simulado, se rechaza (4xx) y no se registra nada.
import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('CP-RF08-02: monto distinto al simulado (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const email = 'qa.rf08.monto@jica.test';
  const negocio = 'QA RF08 Monto';
  let investorId: string;
  let oppId: string;

  async function limpiar() {
    const ids = (
      await prisma.investmentOpportunity.findMany({ where: { businessName: negocio }, select: { id: true } })
    ).map((o) => o.id);
    await prisma.investmentIntent.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.investmentSimulation.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.investmentOpportunity.deleteMany({ where: { id: { in: ids } } });
    await prisma.investor.deleteMany({ where: { user: { email } } });
    await prisma.user.deleteMany({ where: { email } });
  }

  // Simula 1000 y confirma enviando el monto indicado
  async function confirmarCon(amount: number) {
    const sim = await request(app.getHttpServer())
      .post(`/api/v1/opportunities/${oppId}/simulations`)
      .set('x-investor-id', investorId)
      .send({ investmentAmount: 1000 });
    expect(sim.status).toBe(201);
    return request(app.getHttpServer())
      .post(`/api/v1/simulations/${sim.body.simulationId}/confirm`)
      .set('x-investor-id', investorId)
      .send({ amount });
  }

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
    const u = await prisma.user.create({
      data: {
        email, password: 'no-se-usa', firstName: 'Qa', lastName: 'Monto', role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    investorId = u.investor!.id;
    const opp = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF08 Monto', description: 'Oportunidad sintética', businessName: negocio,
        category: 'Gastronomía', location: 'Local', targetAmount: 20000, currentAmount: 5000,
        minAmount: 500, riskLevel: 'low', estimatedReturn: 12, status: 'available',
      },
    });
    oppId = opp.id;
  });

  beforeEach(async () => {
    await prisma.investmentIntent.deleteMany({ where: { opportunityId: oppId } });
  });

  afterAll(async () => {
    await limpiar();
    await app.close();
  });

  it('control: con el mismo monto (1000) responde 201', async () => {
    const res = await confirmarCon(1000);
    expect(res.status).toBe(201);
  });

  it.each([900, 1000.01])('rechaza confirmar %p cuando se simuló 1000', async (amount) => {
    const res = await confirmarCon(amount);
    const intenciones = await prisma.investmentIntent.count({ where: { opportunityId: oppId } });
    expect({ rechazada: res.status >= 400 && res.status < 500, intenciones })
      .toEqual({ rechazada: true, intenciones: 0 });
  });
});
