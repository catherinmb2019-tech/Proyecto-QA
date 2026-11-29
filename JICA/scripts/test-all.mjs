// scripts/test-all.mjs
// Suite completa del proyecto JICA con UN único comando, desde la raíz del repositorio:
//
//   npm run test:all
//
// Pasos (en este orden; si uno falla, los demás se ejecutan igual para producir toda la evidencia):
//   1. Pruebas del backend (Jest, en serie) con informe JSON y cobertura
//   2. Pruebas del frontend (Vitest) con informe JSON y cobertura
//   3. Verificación de que el seed está cargado, y arranque del backend (si no estaba corriendo)
//   4. Pruebas E2E (Playwright), con informe HTML/JSON, capturas y trazas de cada fallo
//   5. Pruebas de rendimiento (k6): listado y simulación
//   6. Limpieza de los datos sintéticos que deja la prueba de carga de la simulación
//
// También se puede correr una parte:  node scripts/test-all.mjs --solo=backend|frontend|e2e|perf
// (los atajos son: npm run test:backend / test:frontend / test:e2e / test:perf)
//
// Requisitos previos (ver "npm run setup"): Node 20+, PostgreSQL con la base creada,
// backend/.env con DATABASE_URL, dependencias instaladas, navegador de Playwright,
// el seed cargado UNA vez (cd backend && npx prisma db seed) y k6 instalado
// (winget install k6 --source winget).
//
// Todo lo que produce queda en la carpeta reports/ (en la corrida completa se borra y se recrea).
// El código de salida es 0 solo si TODOS los pasos pasan. Los fallos que correspondan a defectos
// abiertos (DEF-01 a DEF-05) hacen que la suite termine en rojo: es lo esperado, no se saltan.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createWriteStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND = join(RAIZ, 'backend');
const FRONTEND = join(RAIZ, 'frontend');
const REPORTES = join(RAIZ, 'reports');
const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';

// Inversionista del seed que usa la prueba de carga del listado (backend/prisma/seed.ts)
const CORREO_INVERSIONISTA_SEED = 'inversionista1@jica.local';

const PARTES = ['backend', 'frontend', 'e2e', 'perf'];
const argSolo = process.argv.find((a) => a.startsWith('--solo='));
const solo = argSolo ? argSolo.split('=')[1] : undefined;
if (solo && !PARTES.includes(solo)) {
  console.error(`Valor no válido para --solo: "${solo}". Opciones: ${PARTES.join(', ')}`);
  process.exit(2);
}
const corre = (parte) => !solo || solo === parte;

const resultados = [];

// ---------- utilidades ----------

// Comillas para argumentos con espacios (la ruta del proyecto puede tenerlos, ej. OneDrive)
const q = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

function ejecutar(comando, args, { cwd = RAIZ, env = {} } = {}) {
  return new Promise((listo) => {
    const linea = [comando, ...args.map(q)].join(' ');
    const hijo = spawn(linea, {
      cwd,
      env: { ...process.env, ...env },
      stdio: 'inherit',
      shell: true,
    });
    hijo.on('error', () => listo(1));
    hijo.on('close', (codigo) => listo(codigo ?? 1));
  });
}

async function paso(nombre, fn) {
  console.log(`\n=== ${nombre} ===`);
  const inicio = Date.now();
  let codigo;
  try {
    codigo = await fn();
  } catch (error) {
    console.error(error);
    codigo = 1;
  }
  resultados.push({
    paso: nombre,
    estado: codigo === 0 ? 'aprobado' : 'fallido',
    codigo,
    segundos: Math.round((Date.now() - inicio) / 1000),
  });
  return codigo;
}

function omitir(nombre, motivo) {
  console.log(`\n=== ${nombre} === (omitido: ${motivo})`);
  resultados.push({ paso: nombre, estado: 'omitido', motivo });
}

async function responde(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000) });
    return true; // cualquier respuesta HTTP significa que el servidor está arriba
  } catch {
    return false;
  }
}

async function esperarApi(hijo, segundos = 60) {
  for (let i = 0; i < segundos; i += 1) {
    if (hijo.exitCode !== null) return false;
    if (await responde(API)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

// Acceso a la base con el Prisma del backend (usa backend/.env)
function prismaDelBackend() {
  const requireBackend = createRequire(join(BACKEND, 'package.json'));
  requireBackend('dotenv').config({ path: join(BACKEND, '.env'), quiet: true });
  const { PrismaClient } = requireBackend('@prisma/client');
  return new PrismaClient();
}

async function datosDelSeed() {
  const prisma = prismaDelBackend();
  try {
    const inversionista = await prisma.investor.findFirst({
      where: { user: { email: CORREO_INVERSIONISTA_SEED } },
      select: { id: true },
    });
    const oportunidades = await prisma.investmentOpportunity.count({
      where: { status: 'available', deletedAt: null },
    });
    return { investorId: inversionista?.id, oportunidades };
  } finally {
    await prisma.$disconnect();
  }
}

async function limpiarDatosQA() {
  try {
    const prisma = prismaDelBackend();
    const usuariosQA = { email: { startsWith: 'qa.rnf04.02.' } };
    await prisma.investmentSimulation.deleteMany({ where: { investor: { user: usuariosQA } } });
    await prisma.investor.deleteMany({ where: { user: usuariosQA } });
    await prisma.user.deleteMany({ where: usuariosQA });
    await prisma.$disconnect();
    console.log('Datos sintéticos de la prueba de carga de la simulación eliminados.');
  } catch (error) {
    console.warn('No se pudieron limpiar los datos de la prueba de carga:', error.message);
  }
}

// ---------- requisitos previos ----------

console.log('Comprobando requisitos...');
if (corre('perf') && (await ejecutar('k6', ['version'])) !== 0) {
  console.error(
    '\nk6 no está instalado o la terminal no lo encuentra.\n' +
      'Instálelo con: winget install k6 --source winget (y abra una terminal nueva).\n' +
      'Sin k6 no se pueden correr las pruebas de rendimiento.',
  );
  process.exit(2);
}
if (!existsSync(join(BACKEND, 'node_modules')) || !existsSync(join(FRONTEND, 'node_modules'))) {
  console.error('\nFaltan dependencias. Ejecute primero: npm run setup');
  process.exit(2);
}
if (!existsSync(join(BACKEND, '.env'))) {
  console.error('\nFalta backend/.env con DATABASE_URL (use el archivo de ejemplo del repositorio).');
  process.exit(2);
}

if (!solo) rmSync(REPORTES, { recursive: true, force: true });
mkdirSync(REPORTES, { recursive: true });

// ---------- 1. backend ----------

if (corre('backend')) {
  await paso('1. Pruebas del backend (Jest)', () =>
    ejecutar(
      'npm',
      [
        'test',
        '--',
        '--runInBand',
        '--json',
        '--outputFile=../reports/backend-jest.json',
        '--coverage',
        '--coverageDirectory=../reports/coverage-backend',
      ],
      { cwd: BACKEND },
    ),
  );
}

// ---------- 2. frontend ----------

if (corre('frontend')) {
  await paso('2. Pruebas del frontend (Vitest)', () =>
    ejecutar(
      'npm',
      [
        'test',
        '--',
        '--coverage',
        '--coverage.reportsDirectory=../reports/coverage-frontend',
        '--reporter=default',
        '--reporter=json',
        '--outputFile=../reports/frontend-vitest.json',
      ],
      { cwd: FRONTEND },
    ),
  );
}

// ---------- 3. seed verificado y backend en marcha ----------

let servidor = null;
let backendListo = false;
let investorIdSeed;

if (corre('e2e') || corre('perf')) {
  const seedOk =
    (await paso('3a. Verificación del seed', async () => {
      const datos = await datosDelSeed();
      if (!datos.investorId || datos.oportunidades === 0) {
        console.error(
          '\nEl seed no está cargado en la base de datos.\n' +
            'Cárguelo una sola vez con:  cd backend  y luego  npx prisma db seed',
        );
        return 1;
      }
      investorIdSeed = datos.investorId;
      console.log(
        `Seed correcto: inversionista ${CORREO_INVERSIONISTA_SEED} y ${datos.oportunidades} oportunidades disponibles.`,
      );
      return 0;
    })) === 0;

  if (!seedOk) {
    omitir('3b. Backend en marcha', 'el seed no está cargado');
  } else if (await responde(API)) {
    console.log('\n=== 3b. Backend en marcha === (ya estaba corriendo, se reutiliza)');
    resultados.push({ paso: '3b. Backend en marcha', estado: 'aprobado', detalle: 'reutilizado' });
    backendListo = true;
  } else {
    const compilado = await paso('3b. Compilar el backend', () =>
      ejecutar('npm', ['run', 'build'], { cwd: BACKEND }),
    );
    if (compilado === 0) {
      console.log('Arrancando el backend...');
      const bitacora = createWriteStream(join(REPORTES, 'backend-servidor.log'));
      servidor = spawn(process.execPath, ['dist/main'], {
        cwd: BACKEND,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      servidor.stdout.pipe(bitacora);
      servidor.stderr.pipe(bitacora);
      backendListo = await esperarApi(servidor);
      resultados.push({
        paso: '3c. Arranque del backend',
        estado: backendListo ? 'aprobado' : 'fallido',
        detalle: backendListo ? undefined : 'no respondió en 60 s; ver reports/backend-servidor.log',
      });
    }
  }
}

// ---------- 4. E2E ----------

if (corre('e2e')) {
  if (backendListo) {
    await paso('4. Pruebas E2E (Playwright)', () =>
      ejecutar(
        'npx',
        ['playwright', 'test', '--reporter=list,html,json', '--output=../reports/e2e-artifacts'],
        {
          cwd: FRONTEND,
          env: {
            PLAYWRIGHT_HTML_OUTPUT_DIR: join(REPORTES, 'e2e-html'),
            PLAYWRIGHT_HTML_OPEN: 'never',
            PLAYWRIGHT_JSON_OUTPUT_NAME: join(REPORTES, 'e2e-resultados.json'),
          },
        },
      ),
    );
  } else {
    omitir('4. Pruebas E2E (Playwright)', 'el backend no está disponible');
  }
}

// ---------- 5. rendimiento ----------

if (corre('perf')) {
  if (backendListo) {
    await paso('5a. Rendimiento: listado (k6)', () =>
      ejecutar('k6', [
        'run',
        '-e',
        `INVESTOR_ID=${investorIdSeed}`,
        '--summary-export=reports/k6-listado.json',
        'backend/tests/performance/listado.js',
      ]),
    );
    await paso('5b. Rendimiento: simulación (k6)', () =>
      ejecutar('k6', [
        'run',
        '--summary-export=reports/k6-simulacion.json',
        'backend/tests/performance/simulacion.js',
      ]),
    );
  } else {
    omitir('5a. Rendimiento: listado (k6)', 'el backend no está disponible');
    omitir('5b. Rendimiento: simulación (k6)', 'el backend no está disponible');
  }
}

// ---------- 6. cierre ----------

if (servidor && servidor.exitCode === null) {
  servidor.kill();
  console.log('\nBackend detenido.');
}
if (corre('perf') && backendListo) await limpiarDatosQA();

writeFileSync(join(REPORTES, solo ? `resumen-${solo}.json` : 'resumen.json'), JSON.stringify(resultados, null, 2));

console.log('\n================ RESUMEN ================');
for (const r of resultados) {
  const tiempo = r.segundos !== undefined ? ` (${r.segundos} s)` : '';
  const extra = r.motivo ? ` - ${r.motivo}` : r.detalle ? ` - ${r.detalle}` : '';
  console.log(`${r.estado.toUpperCase().padEnd(9)} ${r.paso}${tiempo}${extra}`);
}
console.log(`\nInformes y evidencia en: ${REPORTES}`);

process.exit(resultados.some((r) => r.estado === 'fallido') ? 1 : 0);
