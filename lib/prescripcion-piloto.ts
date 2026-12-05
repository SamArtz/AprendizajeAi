import sources from './prescripcion-piloto.json';
import type { LegalReply } from './legal-chat';

export function answerPilotPrescription(question: string): LegalReply | undefined {
  // Limit this documentary answer to the general comparison verified against the pilot PDF.
  if (!/c[oó]digo de trabajo de el salvador/iu.test(question)
      || !/prescri/iu.test(question) || !/indemnizaci[oó]n por despido de hecho/iu.test(question)
      || !/salarios adeudados/iu.test(question) || !/vacaciones/iu.test(question)
      || !/interrump|interrupci/iu.test(question)
      || /\d|\b(?:mi caso|me despidieron|me deben|mi demanda|caducidad|suspensi[oó]n)\b/iu.test(question)) return;

  return {
    answer: `### Plazos de prescripción
- **Indemnización por despido de hecho:** 60 días desde la fecha en que ocurrió la causa que motivó la acción. Artículo 610. [Fuente 1]
- **Salarios adeudados y vacaciones:** 180 días desde la fecha en que debió efectuarse el pago. Artículo 613. [Fuente 2]

### Interrupción de la prescripción
Según el artículo 618, la prescripción se interrumpe por:

1. La interposición de la demanda.
2. El reconocimiento expreso o tácito del derecho por la persona a cuyo favor corre el plazo.
3. La fuerza mayor o el caso fortuito debidamente comprobados. [Fuente 3]`,
    sources,
    generated: false,
    version: '2026-09-24',
    notice: 'Consulta documental basada en la edición del Código de Trabajo del piloto. Verifica su vigencia para el caso concreto.',
  };
}
