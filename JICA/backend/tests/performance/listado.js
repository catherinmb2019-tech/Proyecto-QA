// backend/tests/performance/listado.js
// CP-RNF04-01 · Carga creciente en el listado (Rendimiento · Eficiencia de desempeño)
//
// Umbral declarado ANTES de ejecutar:
//   p95 del tiempo de respuesta < 1000 ms en CADA etapa, y 0 % de errores en cada etapa.
//
// Etapas (una detrás de otra, con 5 s de pausa entre ellas):
//   etapa_10  ->  10 usuarios virtuales durante 30 s
//   etapa_50  ->  50 usuarios virtuales durante 30 s
//   etapa_100 -> 100 usuarios virtuales durante 30 s
//
// Cada usuario virtual hace GET /opportunities y espera 1 s antes de repetir (tiempo de pensar).
// Solo se ejecuta contra el sistema propio en local (localhost).
//
// Uso (desde la carpeta backend):
//   k6 run -e INVESTOR_ID=<id de un inversionista existente> tests/performance/listado.js
// Opcional: -e BASE_URL=http://localhost:3000/api/v1

import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000/api/v1';
const INVESTOR_ID = __ENV.INVESTOR_ID;

function etapa(vus, inicio) {
  return {
    executor: 'constant-vus',
    vus,
    duration: '30s',
    startTime: inicio,
    exec: 'listado',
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
    checks: ['rate==1'],
  },
};

export function setup() {
  if (!INVESTOR_ID) {
    throw new Error('Falta INVESTOR_ID. Ejemplo: k6 run -e INVESTOR_ID=<uuid> tests/performance/listado.js');
  }

  // Verificación previa: el sistema responde y el id sirve. Si no, no tiene sentido medir.
  const res = http.get(`${BASE_URL}/opportunities`, {
    headers: { 'x-investor-id': INVESTOR_ID },
  });
  if (res.status !== 200) {
    throw new Error(`Verificación previa fallida: el listado respondió ${res.status}`);
  }
}

export function listado() {
  const res = http.get(`${BASE_URL}/opportunities`, {
    headers: { 'x-investor-id': INVESTOR_ID },
  });

  check(res, {
    'estado 200': (r) => r.status === 200,
    'devuelve un arreglo': (r) => Array.isArray(r.json()),
  });

  sleep(1);
}