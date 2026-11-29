// frontend/tests/e2e/navegacion/detalle-inexistente.spec.ts
// CP-RF10-01 · Detalle con id inexistente (Funcional · Sistema E2E · Negativo)
// Resultado esperado (definido antes de ejecutar):
//   Con sesión activa, al abrir directamente la URL del detalle de una oportunidad que no existe,
//   la aplicación muestra un mensaje claro de oportunidad no encontrada y una forma de volver,
//   sin pantalla en blanco ni texto técnico (códigos de estado, nombres de librerías o errores internos).
// Sin respuestas simuladas: la pantalla habla con el backend real. Requiere el backend en http://localhost:3000.

import { expect, test } from '@playwright/test';

const API = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:3000/api/v1';
const EMAIL = 'qa.rf10@jica.test';
const PASSWORD = process.env.QA_PASSWORD;
// Id con formato de UUID válido que no existe en la base de datos
const ID_INEXISTENTE = '11111111-1111-4111-8111-111111111111';

test.describe('Detalle con id inexistente (backend real)', () => {
  test.beforeAll(async ({ request }) => {
    if (!PASSWORD) {
      throw new Error('Define la variable QA_PASSWORD (contraseña inventada, mínimo 8 caracteres)');
    }
    // Cuenta sintética. Si ya existe de una corrida anterior, el registro se rechaza y se sigue con el login.
    await request.post(`${API}/auth/register`, {
      data: { email: EMAIL, password: PASSWORD, firstName: 'Qa', lastName: 'Navegacion' },
    });
  });

  // La captura se guarda siempre, pase o falle la prueba
  test.afterEach(async ({ page }) => {
    await page.screenshot({ path: '../evidencia/P1/CP-RF10-01/detalle-inexistente.png', fullPage: true });
  });

  test('CP-RF10-01: un id inexistente muestra mensaje claro de no encontrada y forma de volver', async ({ page }) => {
    await page.goto('/auth');
    await page.getByLabel(/correo electronico/i).fill(EMAIL);
    await page.getByLabel(/contrasena/i).fill(PASSWORD!);
    await page.getByRole('button', { name: /^entrar$/i }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto(`/opportunities/${ID_INEXISTENTE}`);

    const cuerpo = page.locator('body');

    // 1) Termina la carga y aparece algún aviso (no queda en blanco ni cargando para siempre)
    await expect(cuerpo).toContainText(/no se pudo|no encontr|no existe/i, { timeout: 20_000 });

    // 2) El mensaje dice con claridad que la oportunidad no se encontró
    await expect(cuerpo).toContainText(/no (se )?encontr|no existe/i);

    // 3) No se filtra texto técnico
    await expect(cuerpo).not.toContainText(/status code|axios|request failed|stack|undefined|\[object/i);

    // 4) Hay una forma de volver al dashboard
    await expect(
      page.getByRole('link', { name: /dashboard/i }).or(page.getByRole('button', { name: /dashboard|volver/i })).first(),
    ).toBeVisible();
  });
});