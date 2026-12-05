import sources from './lavado-fuentes.json';
import type { LegalReply } from './legal-chat';

export function answerPilotLaundering(question: string): LegalReply | undefined {
  if (!/ley contra el lavado de dinero y de activos|decreto(?: legislativo)?\s+426\b/iu.test(question)
      || /\b(?:498|derogad[ao]|19\d{2}|20[01]\d|202[0-4])\b/iu.test(question)) return;

  const notary = /notar[ií]/iu.test(question) && /report/iu.test(question)
    && /inmueble|inmobiliari/iu.test(question) && /penal|encubr/iu.test(question);
  const border = /aduan|aeropuerto/iu.test(question) && /ingres|salir|entrar/iu.test(question)
    && /efectivo/iu.test(question) && /declar/iu.test(question);
  if (!notary && !border) return;

  const answer = notary ? `
El Decreto Legislativo 426 derogó la ley anterior denominada Ley Contra el Lavado de Dinero y de Activos. [Fuente 61]

### Notaría y reportes
- **Sujeto obligado.** El artículo 7, numeral 7, incluye a los notarios cuando realizan para sus clientes actividades como la compraventa de inmuebles o la creación de personas jurídicas. [Fuente 7]
- **Operación sospechosa.** El pago fraccionado y la negativa a justificar el origen de los fondos son datos que ameritan análisis. El artículo 24 prevé hasta 15 días hábiles desde la detección de la operación inusual para analizarla. Permite una sola prórroga por el mismo período, previa solicitud del oficial de cumplimiento a la UIF. Si hay elementos suficientes para considerarla sospechosa, debe reportarse a la **UIF** con prontitud y, como máximo, 24 horas después de terminar el análisis. Este reporte no depende del monto. [Fuente 24]
- **Operaciones reguladas.** El artículo 25 contempla operaciones vinculadas acumuladas durante un mes y prevé su reporte a la UIF en cinco días hábiles. Los umbrales dependen del reglamento. Con este artículo solo no se puede confirmar si los montos del caso activan ese reporte. [Fuente 25]

### Consecuencias penales
El artículo 40 establece una pena base de **9 a 15 años** por lavado cuando se acreditan sus elementos. El artículo 42 distingue supuestos de encubrimiento con penas de **5 a 10 años** para las letras a) y b), y de **4 a 8 años** para las letras c), d) y e). La operación descrita por sí sola no acredita el origen delictivo, el conocimiento ni los demás elementos del tipo que corresponda. [Fuente 40] [Fuente 42]
` : `
El Decreto Legislativo 426 derogó la ley anterior denominada Ley Contra el Lavado de Dinero y de Activos. [Fuente 61]

- **Declaración.** Al entrar o salir de El Salvador, el artículo 43 contempla la declaración ante la **autoridad aduanera** desde **US$15,000**, individualmente o en conjunto, o su equivalente. Omitir la declaración o declarar falsamente en el supuesto del artículo se sanciona con **3 a 5 años de prisión**. [Fuente 43]
- **Medidas sobre los fondos.** El artículo 47 permite al juez ordenar medidas cautelares, incluida la incautación de bienes, durante la investigación o el proceso. Ese artículo fundamenta la medida judicial. Para precisar las facultades inmediatas de la aduana en ese supuesto hace falta consultar también la normativa aduanera aplicable. [Fuente 47]
- **Posible lavado.** Si se acredita el origen delictivo y concurren los demás elementos del artículo 40, la pena base por lavado es de **9 a 15 años**. La falta de declaración o de un comprobante por sí sola no acredita esos elementos. [Fuente 40]
`;
  const cited = notary
    ? [sources[7], sources[24], sources[25], sources[40], sources[42], sources[61]]
    : [sources[40], sources[43], sources[47], sources[61]];
  return {
    answer: answer.trim(), sources: cited, generated: false, version: 'Decreto Legislativo 426',
    notice: 'Consulta documental basada en la edición del piloto. Verifica la vigencia y la normativa complementaria aplicable.',
  };
}
