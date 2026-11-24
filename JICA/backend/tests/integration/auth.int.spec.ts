// backend/test/auth.int.spec.ts
// CP-RF02-01 · Inicio de sesión válido (Funcional · Integración)
// Resultado esperado (definido antes de ejecutar):
//   201 con id, email, firstName, lastName, role: "investor" e investorId.
//   La respuesta no incluye password.
//   La cantidad de filas en User e Investor no cambia.

import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { hash } from 'bcryptjs';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('Auth · login (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  // Datos sintéticos, propios de la prueba. No dependen del seed.
  const testEmail = 'qa.rf02.01@jica.test';
  const testPassword = 'Prueba1234';
  let userId: string;
  let investorId: string;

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
    await prisma.investor.deleteMany({ where: { user: { email: testEmail } } });
    await prisma.user.deleteMany({ where: { email: testEmail } });

    const user = await prisma.user.create({
      data: {
        email: testEmail,
        password: await hash(testPassword, 10),
        firstName: 'Qa',
        lastName: 'Prueba',
        role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    userId = user.id;
    investorId = user.investor!.id;
  });

  afterAll(async () => {
    await prisma.investor.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await app.close();
  });

  it('CP-RF02-01: login válido devuelve los datos básicos y no crea registros', async () => {
    const usersBefore = await prisma.user.count();
    const investorsBefore = await prisma.investor.count();

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: testPassword });

    // Respuesta
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: userId,
      email: testEmail,
      firstName: 'Qa',
      lastName: 'Prueba',
      role: 'investor',
      investorId,
    });
    expect(res.body).not.toHaveProperty('password');

    // Efecto de lado: el login no escribe nada
    expect(await prisma.user.count()).toBe(usersBefore);
    expect(await prisma.investor.count()).toBe(investorsBefore);
  });

  // CP-RF02-02 · Credenciales inválidas (Funcional · Integración · Negativo)
  // Resultado esperado (definido antes de ejecutar):
  //   a) y b) 401 con el mismo mensaje genérico (no revela si el correo existe), sin token.
  //   c) 400 con los campos faltantes.
  describe('CP-RF02-02: login inválido', () => {
    it.each([
      [
        'a) contraseña incorrecta',
        { email: testEmail, password: 'ClaveIncorrecta1' },
      ],
      [
        'b) correo no registrado',
        { email: 'no.existe.rf02@jica.test', password: testPassword },
      ],
    ])('%s -> 401 con mensaje genérico y sin token', async (_nombre, body) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send(body);

      expect(res.status).toBe(401);
      expect(res.body.statusCode).toBe(401);
      expect(res.body.message).toBe('Credenciales inválidas');
      expect(res.body).not.toHaveProperty('token');
      expect(res.body).not.toHaveProperty('accessToken');
      expect(res.body).not.toHaveProperty('password');
    });

    it.each([
      ['c) sin cuerpo', {}, ['email', 'password']],
      ['c) correo vacío', { email: '', password: testPassword }, ['email']],
      ['c) contraseña vacía', { email: testEmail, password: '' }, ['password']],
      ['c) ambos vacíos', { email: '', password: '' }, ['email', 'password']],
    ])('%s -> 400 indicando los campos', async (_nombre, body, campos) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send(body);

      expect(res.status).toBe(400);
      for (const campo of campos) {
        expect(JSON.stringify(res.body.message)).toContain(campo);
      }
      expect(res.body).not.toHaveProperty('token');
    });
  });
});