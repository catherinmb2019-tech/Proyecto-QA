// frontend/tests/e2e/simulation/simulacion-real.spec.ts
// CP-RF07-04 · Simular una inversión desde la interfaz, contra el backend real (Funcional · Sistema E2E · Camino feliz)
// Resultado esperado (definido antes de ejecutar):
//   Con la oportunidad «Café Alma» (monto mínimo 1000, retorno estimado 10 % según el seed) y monto 1000,
//   la pantalla de confirmación muestra: monto USD 1 000, ROI estimado 10 %, ganancia estimada USD 100
//   y total estimado USD 1 100 (a mano: 1000 + 1000 × 10 / 100). No se confirma la intención (eso es RF-08).
// Sin respuestas simuladas: la pantalla habla con el backend real. Requiere el backend en http://localhost:3000.

import { expect, test } from '@playwright/test';

const API = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:3000/api/v1';
const EMAIL = 'qa.rf07@jica.test';
const PASSWORD = process.env.QA_PASSWORD;

test.describe('Simulación desde la interfaz (backend real)', () => {
  test.beforeAll(async ({ request }) => {
    if (!PASSWORD) {
      throw new Error('Define la variable QA_PASSWORD (contraseña inventada, mínimo 8 caracteres)');
    }
    // Cuenta sintética. Si ya existe de una corrida anterior, el registro se rechaza y se sigue con el login.
    await request.post(`${API}/auth/register`, {
      data: { email: EMAIL, password: PASSWORD, firstName: 'Qa', lastName: 'Simulacion' },
    });
  });

  test('CP-RF07-04: monto 1000 en Café Alma muestra ROI 10 %, ganancia 100 y total 1100', async ({ page }) => {
    await page.goto('/auth');
    await page.getByLabel(/correo electronico/i).fill(EMAIL);
    await page.getByLabel(/contrasena/i).fill(PASSWORD!);
    await page.getByRole('button', { name: /^entrar$/i }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    // Botón «Ver detalles» de la tarjeta de Café Alma
    await page
      .getByText('Café Alma')
      .first()
      .locator('xpath=ancestor::*[.//button[contains(., "Ver detalles")]][1]')
      .getByRole('button', { name: /ver detalles/i })
      .click();

    await page.getByRole('button', { name: /simular inversión/i }).click();
    await page.getByLabel(/monto de inversión/i).fill('1000');
    await page.getByRole('button', { name: /confirmar simulación/i }).click();

    await expect(page).toHaveURL(/\/simulations\/[0-9a-f-]+\/confirmation$/);

    const tarjeta = (titulo: string) => page.locator('article').filter({ hasText: titulo });
    await expect(tarjeta('Monto de inversión')).toContainText(/USD\s*1\s*000/);
    await expect(tarjeta('ROI estimado')).toContainText(/10(\.0)?\s*%/);
    await expect(tarjeta('Ganancia estimada')).toContainText(/USD\s*100(?!\d)/);
    await expect(tarjeta('Total estimado al finalizar')).toContainText(/USD\s*1\s*100/);

    await page.screenshot({ path: '../evidencia/P1/CP-RF07-04/confirmacion.png', fullPage: true });
  });
});