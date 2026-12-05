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

const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');
const dayMs = 86_400_000;
const dateFormat = new Intl.DateTimeFormat('es-SV', { dateStyle: 'long', timeZone: 'UTC' });
const datePattern = '(\\d{1,2}) de (' + months.join('|') + ')(?: de (\\d{4}))?';

function calendarDate(day: string, month: string, year: string): number | undefined {
  const index = months.indexOf(month.toLowerCase());
  const time = Date.UTC(Number(year), index, Number(day));
  const date = new Date(time);
  if (date.getUTCFullYear() === Number(year) && date.getUTCMonth() === index && date.getUTCDate() === Number(day)) return time;
}

export function calculatePilotPrescription(question: string): LegalReply | undefined {
  const pattern = new RegExp(
    '^Para este caso hipot[eé]tico, me despidieron el ' + datePattern
    + '\\. Los salarios pendientes deb[ií]an pagarse el ' + datePattern
    + ' y las vacaciones el ' + datePattern
    + '\\. No present[eé] demanda, el empleador no reconoci[oó] la deuda y no hubo fuerza mayor ni caso fortuito\\.'
    + ' Al ' + datePattern
    + ', [¿]?qu[eé] reclamos seguir[ií]an a tiempo seg[uú]n los art[ií]culos 610, 613 y 618\\? Explica el c[aá]lculo por separado y cita las fuentes\\.?$', 'iu',
  );
  const match = pattern.exec(question.trim());
  if (!match) return;
  const [, dismissalDay, dismissalMonth, dismissalYear, wageDay, wageMonth, wageYear,
    vacationDay, vacationMonth, vacationYear, cutoffDay, cutoffMonth, cutoffYear] = match;
  const missingYear = (month: string, year?: string) => year
    ?? (month.toLowerCase() === dismissalMonth.toLowerCase() ? dismissalYear : undefined);
  const starts = [
    dismissalYear && calendarDate(dismissalDay, dismissalMonth, dismissalYear),
    calendarDate(wageDay, wageMonth, missingYear(wageMonth, wageYear) ?? ''),
    calendarDate(vacationDay, vacationMonth, missingYear(vacationMonth, vacationYear) ?? ''),
  ];
  const cutoff = cutoffYear && calendarDate(cutoffDay, cutoffMonth, cutoffYear);
  if (!cutoff || starts.some(start => typeof start !== 'number' || start > cutoff)) return;
  const claims = [
    { label: 'Indemnización por despido de hecho', days: 60, reference: '[Fuente 1]' },
    { label: 'Salarios pendientes', days: 180, reference: '[Fuente 2]' },
    { label: 'Vacaciones', days: 180, reference: '[Fuente 2]' },
  ];
  const lines = claims.map(({ label, days, reference }, index) => {
    const start = Number(starts[index]);
    const elapsed = (cutoff - start) / dayMs;
    const status = elapsed > days ? 'plazo transcurrido' : elapsed === days ? 'último día del cómputo calendario' : 'dentro del plazo';
    return `- **${label}.** ${dateFormat.format(start)} + ${days} días = **${dateFormat.format(start + days * dayMs)}**. Han transcurrido ${elapsed} días: ${status}. ${reference}`;
  });
  return {
    answer: `### Resultado al ${dateFormat.format(cutoff)}\n\n${lines.join('\n')}\n\nSegún los hechos del supuesto, no ocurrió ninguna de las causas de interrupción del artículo 618. [Fuente 3]`,
    sources, generated: false, version: '2026-09-24',
    notice: 'Cómputo en días calendario para el supuesto indicado. Verifica la vigencia y las reglas aplicables al caso concreto.',
  };
}
