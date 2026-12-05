import sources from './prescripcion-fuentes.json';
import type { LegalReply } from './legal-chat';

export function answerPilotPrescription(question: string): LegalReply | undefined {
  const intake = /\bqu[eé] datos necesitas para determinar si todav[ií]a puedo reclamar en el salvador\b/iu.test(question)
    && /\bme despidieron\b/iu.test(question) && /salarios y vacaciones pendientes/iu.test(question);
  const comparison = /c[oó]digo de trabajo de el salvador/iu.test(question)
    && /prescri/iu.test(question) && /indemnizaci[oó]n por despido de hecho/iu.test(question)
    && /salarios adeudados/iu.test(question) && /vacaciones/iu.test(question)
    && /interrump|interrupci/iu.test(question);
  if ((!intake && !comparison) || /\d|\b(?:mi demanda|caducidad|suspensi[oó]n)\b/iu.test(question)
      || (!intake && /\b(?:mi caso|me despidieron|me deben)\b/iu.test(question))) return;

  const missingFacts = intake ? `### Datos que necesito
1. ¿En qué fecha ocurrió el despido?
2. ¿Cuándo debía pagarse cada salario y cuándo debían pagarse las vacaciones?
3. ¿Presentaste una demanda, el empleador reconoció el derecho o hubo fuerza mayor o caso fortuito comprobable? Si ocurrió alguno de esos hechos, ¿en qué fecha?

Con esas fechas se puede revisar cada reclamo por separado.

` : '';

  return {
    answer: `${missingFacts}### Plazos de prescripción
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
