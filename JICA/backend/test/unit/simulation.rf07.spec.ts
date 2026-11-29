// backend/tests/unit/simulation.rf07.spec.ts
// RF-07 · Simulación de inversión (Funcional · Unitaria)
//
// CP-RF07-01 · Cálculo del retorno estimado (Camino feliz)
// Resultado esperado (definido antes de ejecutar):
//   Con monto 1000 y retorno estimado de la oportunidad 12 (%), el servicio entrega al repositorio
//   estimatedProfit = 120 y totalReturn = 1120 (retorno = monto + monto × 12 / 100, hecho a mano).
//
// CP-RF07-02 · Frontera del monto mínimo (Frontera)
// Resultado esperado (definido antes de ejecutar):
//   Con monto mínimo de la oportunidad 1000: el monto 999.99 se rechaza con BadRequestException
//   y no se crea simulación; el monto 1000 se acepta y se crea la simulación.
//
// CP-RF07-03 · Montos cero y negativo (Negativo)
// Resultado esperado (definido antes de ejecutar):
//   Los montos 0 y -500 se rechazan: el DTO reporta error de validación y el servicio lanza
//   BadRequestException, sin crear simulación.

import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SimulationService } from '../../src/simulation/simulation.service';
import { SimulationRepository } from '../../src/simulation/simulation.repository';
import { OpportunitiesService } from '../../src/opportunities/opportunities.service';
import { InvestmentIntentRepository } from '../../src/simulation/investment-intent.repository';
import { CreateSimulationDto } from '../../src/simulation/dto/create-simulation.dto';

function oportunidad(minAmount: number, estimatedReturn: number) {
  return {
    opportunityId: 'op-qa',
    title: 'Oportunidad QA',
    businessName: 'Negocio QA',
    category: 'Gastronomía',
    location: 'Local',
    targetAmount: 50000,
    currentAmount: 0,
    minAmount,
    riskLevel: 'medium',
    estimatedReturn,
    status: 'available',
  };
}

describe('Simulación de inversión (RF-07) · unitaria', () => {
  let service: SimulationService;
  const simulationRepository = { createSimulation: jest.fn() };
  const opportunitiesService = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    simulationRepository.createSimulation.mockResolvedValue({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SimulationService,
        { provide: SimulationRepository, useValue: simulationRepository },
        { provide: OpportunitiesService, useValue: opportunitiesService },
        { provide: InvestmentIntentRepository, useValue: {} },
      ],
    }).compile();

    service = module.get<SimulationService>(SimulationService);
  });

  it('CP-RF07-01: monto 1000 con retorno 12 % da utilidad 120 y total 1120', async () => {
    opportunitiesService.findOne.mockResolvedValue(oportunidad(500, 12));

    await service.createSimulation('op-qa', 'inv-qa', { investmentAmount: 1000 });

    // Lo que el servicio entrega al repositorio para guardar: ahí está el cálculo real
    const guardado = simulationRepository.createSimulation.mock.calls[0][0];
    // Se comparan ambos datos juntos para que, si falla, la salida muestre los dos
    expect({ estimatedProfit: guardado.estimatedProfit, totalReturn: guardado.totalReturn }).toEqual({
      estimatedProfit: 120,
      totalReturn: 1120,
    });
  });

  it('CP-RF07-02: monto 999.99 (justo debajo del mínimo 1000) se rechaza y no se crea simulación', async () => {
    opportunitiesService.findOne.mockResolvedValue(oportunidad(1000, 12));

    await expect(
      service.createSimulation('op-qa', 'inv-qa', { investmentAmount: 999.99 }),
    ).rejects.toThrow(BadRequestException);
    expect(simulationRepository.createSimulation).not.toHaveBeenCalled();
  });

  it('CP-RF07-02: monto 1000 (igual al mínimo) se acepta y se crea la simulación', async () => {
    opportunitiesService.findOne.mockResolvedValue(oportunidad(1000, 12));

    await service.createSimulation('op-qa', 'inv-qa', { investmentAmount: 1000 });

    expect(simulationRepository.createSimulation).toHaveBeenCalledTimes(1);
  });

  it.each([[0], [-500]])('CP-RF07-03: monto %i se rechaza (DTO y servicio) y no se crea simulación', async (monto) => {
    opportunitiesService.findOne.mockResolvedValue(oportunidad(1000, 12));

    const erroresDto = await validate(plainToInstance(CreateSimulationDto, { investmentAmount: monto }));
    await expect(
      service.createSimulation('op-qa', 'inv-qa', { investmentAmount: monto }),
    ).rejects.toThrow(BadRequestException);

    expect({
      dtoRechaza: erroresDto.length > 0,
      simulacionCreada: simulationRepository.createSimulation.mock.calls.length > 0,
    }).toEqual({ dtoRechaza: true, simulacionCreada: false });
  });
});