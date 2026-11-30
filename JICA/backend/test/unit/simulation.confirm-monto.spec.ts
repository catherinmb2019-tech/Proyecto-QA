// CP-RF08-05 · Unitaria · Responsable: Evelyn
// Esperado: el monto registrado es exactamente el simulado (incluidos centavos).
import { Test } from '@nestjs/testing';
import { SimulationService } from '../../src/simulation/simulation.service';
import { SimulationRepository } from '../../src/simulation/simulation.repository';
import { OpportunitiesService } from '../../src/opportunities/opportunities.service';
import { InvestmentIntentRepository } from '../../src/simulation/investment-intent.repository';

describe('CP-RF08-05: monto confirmado igual al simulado', () => {
  let service: SimulationService;
  const simulationRepository = { findById: jest.fn() };
  const opportunitiesService = { findOne: jest.fn() };
  const intentRepository = { findBySimulationId: jest.fn(), createIntent: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const ref = await Test.createTestingModule({
      providers: [
        SimulationService,
        { provide: SimulationRepository, useValue: simulationRepository },
        { provide: OpportunitiesService, useValue: opportunitiesService },
        { provide: InvestmentIntentRepository, useValue: intentRepository },
      ],
    }).compile();
    service = ref.get(SimulationService);
  });

  it.each([1000, 1000.01, 0.01])('monto simulado %p se registra igual', async (monto) => {
    simulationRepository.findById.mockResolvedValue({
      simulationId: 'sim-1', investorId: 'inv-1', opportunityId: 'opp-1',
      amount: monto, estimatedReturn: 12, riskLevel: 'low', simulatedAt: new Date(),
    });
    opportunitiesService.findOne.mockResolvedValue({ opportunityId: 'opp-1', status: 'available' });
    intentRepository.findBySimulationId.mockResolvedValue(null);
    intentRepository.createIntent.mockImplementation(async (data) => ({ id: 'intent-1', ...data }));

    await service.confirmSimulation('sim-1', 'inv-1');

    expect(intentRepository.createIntent).toHaveBeenCalledTimes(1);
    expect(intentRepository.createIntent.mock.calls[0][0].amount).toBe(monto);
  });
});