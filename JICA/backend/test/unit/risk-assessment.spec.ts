import { RiskAssessmentFactory } from '../../src/investments/factories/risk-assessment.factory';

describe('Umbrales del componente de riesgo (RF-06) · unitaria', () => {
  it.each([
    [85, 'LOW'],
    [80, 'LOW'],
    [79, 'MEDIUM'],
    [50, 'MEDIUM'],
    [49, 'HIGH'],
  ])('CP-RF06-02: score %i se clasifica como %s', (score, esperado) => {
    expect(RiskAssessmentFactory.create(score).level).toBe(esperado);
  });
});