// backend/tests/performance/simulacion.js
// CP-RNF04-02 · Carga creciente en la simulación (Rendimiento · Eficiencia de desempeño)
//
// Umbral declarado ANTES de ejecutar:
//   p95 del tiempo de respuesta < 1000 ms en CADA etapa, y 0 % de errores en cada etapa.
//
// Etapas (una detrás de otra, con 5 s de pausa entre ellas):
//   etapa_10  ->  10 usuarios virtuales durante 30 s
//   etapa_50  ->  50 usuarios virtuales durante 30 s
//   etapa_100 -> 100 usuarios virtuales durante 30 s
//
// Cada usuario virtual hace POST /opportunities/:id/simulations y espera 1 s antes de repetir.
// Cada petición crea una fila en InvestmentSimulation: por eso setup() registra un inversionista
// sintético propio (qa.rnf04.02.<marca>@jica.test) y las simulaciones quedan asociadas a él,
// para poder borrarlas al terminar sin tocar los datos del seed (ver la limpieza en el caso).
// Solo se ejecuta contra el sistema propio en local (localhost).
//
// Uso (desde la carpeta backend):
//   k6 run --summary-export=CP-RNF04-02_resumen.json tests/performance/simulacion.js
// Opcional: -e BASE_URL=http://localhost:3000/api/v1

import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000/api/v1';

function etapa(vus, inicio) {
  return {
    executor: 'constant-vus',
    vus,
    duration: '30s',
    startTime: inicio,
    exec: 'simulacion',
  };
}

export const options = {
  scenarios: {
    etapa_10: etapa(10, '0s'),
    etapa_50: etapa(50, '35s'),
    etapa_100: etapa(100, '70s'),
  },
  thresholds: {
    'http_req_duration{scenario:etapa_10}': ['p(95)<1000'],
    'http_req_duration{scenario:etapa_50}': ['p(95)<1000'],
    'http_req_duration{scenario:etapa_100}': ['p(95)<1000'],
    'http_req_failed{scenario:etapa_10}': ['rate==0'],
    'http_req_failed{scenario:etapa_50}': ['rate==0'],
    'http_req_failed{scenario:etapa_100}': ['rate==0'],
    // Evita aprobar "en vacío": cada etapa debe haber enviado peticiones
    'http_reqs{scenario:etapa_10}': ['count>0'],
    'http_reqs{scenario:etapa_50}': ['count>0'],
    'http_reqs{scenario:etapa_100}': ['count>0'],
    checks: ['rate==1'],
  },
};

export function setup() {
  // 1. Inversionista sintético propio, creado con el registro del propio sistema
  const email = `qa.rnf04.02.${Date.now()}@jica.test`;
  const registro = http.post(
    `${BASE_URL}/auth/register`,
    JSON.stringify({
      email,
      password: 'Prueba1234',
      firstName: 'Qa',
      lastName: 'Carga',
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  if (registro.status !== 201) {
    throw new Error(`No se pudo registrar el inversionista sintético: respondió ${registro.status}`);
  }
  const investorId = registro.json('investorId');

  // 2. Una oportunidad disponible (del seed) sobre la que simular
  const listado = http.get(`${BASE_URL}/opportunities`, {
    headers: { 'x-investor-id': investorId },
  });
  if (listado.status !== 200) {
    throw new Error(`Verificación previa fallida: el listado respondió ${listado.status}`);
  }
  const oportunidades = listado.json();
  if (!Array.isArray(oportunidades) || oportunidades.length === 0) {
    throw new Error('No hay oportunidades disponibles. Carguen el seed: npx prisma db seed');
  }
  const oportunidad = oportunidades[0];
  const monto = Math.max(1000, oportunidad.minAmount);

  console.log(
    `Inversionista sintético: ${email} | Oportunidad: ${oportunidad.businessName} | Monto: ${monto} | Rendimiento: ${oportunidad.estimatedReturn}%`,
  );

  return {
    investorId,
    opportunityId: oportunidad.opportunityId,
    monto,
    rendimiento: oportunidad.estimatedReturn,
  };
}

export function simulacion(datos) {
  const res = http.post(
    `${BASE_URL}/opportunities/${datos.opportunityId}/simulations`,
    JSON.stringify({ investmentAmount: datos.monto }),
    {
      headers: {
        'Content-Type': 'application/json',
        'x-investor-id': datos.investorId,
      },
    },
  );

  const totalEsperado = datos.monto * (1 + datos.rendimiento / 100);

  check(res, {
    'estado 201': (r) => r.status === 201,
    'devuelve simulationId': (r) => typeof r.json('simulationId') === 'string',
    'cálculo correcto (retorno total)': (r) => Math.abs(r.json('totalReturn') - totalEsperado) < 0.01,
  });

  sleep(1);
}