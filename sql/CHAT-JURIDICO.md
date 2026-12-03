# Piloto de chat jurídico

Ruta: `/chat-juridico`. Requiere una sesión de Adaptia y una cuenta cuyo correo
esté autorizado en `CHAT_JURIDICO_EMAILS`. El enlace está en la navegación cuando
hay sesión. Usuarios no autorizados no pueden consultar el endpoint.

## Configuración inicial

Ejecuta `npm run db:auth` para preparar la tabla de conversaciones. El comando
puede repetirse y conserva los datos. La búsqueda usa los documentos ya
importados mediante `npm run db:juridica` o `npm run db:juridica -- --lavado`.

Añade a tu `.env`, conservando el resto:

```dotenv
CHAT_JURIDICO_EMAILS=tu-correo-registrado@example.com
CHAT_JURIDICO_PRUEBA_IA=false
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4.1-mini
```

Sustituye el correo de ejemplo por el de tu cuenta de Adaptia. Se pueden autorizar
varios correos separados por comas. Reinicia `npm run dev` tras cambiar el archivo.
Con esa configuración el chat funciona como búsqueda documental, sin llamadas
al proveedor. Consulta `artículo 198`, `aguinaldo` o `vacaciones`.

## Activar la explicación con OpenAI para pruebas

1. Crea un proyecto y una clave en https://platform.openai.com/api-keys y configura
   facturación de API; la suscripción de ChatGPT no incluye este consumo.
2. Guarda la clave en `OPENAI_API_KEY` de `.env`. Nunca la compartas en el chat,
   navegador ni repositorio y no uses el prefijo `NEXT_PUBLIC_`.
3. Para pruebas internas con esta compilación pendiente de verificar, configura
   `CHAT_JURIDICO_PRUEBA_IA=true`. Es una activación explícita de prueba, no una
   certificación de vigencia ni una habilitación pública de los documentos.
4. Reinicia el servidor y abre `/chat-juridico` con la cuenta autorizada.

La pregunta, hasta tres preguntas previas de la misma conversación, hasta dieciséis
fragmentos y sus notas legales se envían a OpenAI. Se solicita
`store: false`; esto no equivale a un acuerdo de retención cero del proveedor.
Usa casos ficticios y comprueba las condiciones de tratamiento antes de usar datos
confidenciales. El cliente muestra las páginas del PDF, no inventa enlaces a una
URL oficial que todavía no se ha registrado.

## Alcance y controles

- La búsqueda consulta la última versión importada de cada ley y busca los
  distintos apartados de una pregunta por separado. Incluye fragmentos
  contiguos del mismo artículo, remisiones internas y excepciones que
  remiten a los artículos recuperados. Si un número coincide en varias leyes,
  indica la ley en la pregunta.
- La respuesta presenta cada apartado por separado. Cada conclusión publicada
  incluye pasajes que se comparan con el fragmento original. El panel de
  fuentes muestra esos pasajes y los puntos sin respaldo se señalan como
  pendientes. La búsqueda tiene un presupuesto de contexto y no certifica
  que todo el ordenamiento esté cubierto.
- Los antecedentes se recuperan al mencionar el número de decreto y se
  muestran en modo documental.
- Las conversaciones se guardan en PostgreSQL por cuenta. El historial permite
  reabrirlas y eliminarlas. Una nueva consulta inicia otro hilo.
- El servidor exige sesión, correo autorizado y origen válido; limita a diez
  consultas por cuenta cada quince minutos y acota cuerpo, longitud y respuesta.
- El proveedor debe devolver fuentes presentes en los fragmentos suministrados.
  Si falla, se agota el tiempo o devuelve citas inválidas, se muestran los
  documentos sin presentar la respuesta como una explicación generada válida.
- Validar las citas no verifica que todas las afirmaciones de la respuesta estén
  respaldadas. Falta evaluación jurídica, cotejo de tablas, reformas posteriores,
  búsqueda semántica y pruebas de precisión antes de habilitarlo a clientes.
- No se realizan acciones ni modificaciones de expedientes con el modelo.

## Verificación realizada

`node --test tests/legal-chat.test.cjs` cubre acceso cerrado por defecto,
activación explícita del piloto, límites del cuerpo, configuración del proveedor,
notas legales y rechazo de citas desconocidas y respuestas incompletas.

`npm run build` pasa. Se verificaron por HTTP con una base temporal: redirección
al login, errores 401/403, consulta autenticada con fuentes, proveedor sin clave,
consulta sin resultados, rechazo de entrada excesiva, página autenticada y
límite de frecuencia. Las respuestas de OpenAI se probaron con un proveedor
simulado; no se ha verificado una llamada real ni la calidad jurídica del modelo.

## Diagnóstico del proveedor

Si la generación falla, el chat conserva las fuentes y muestra un código:
`OPENAI_AUTH` (clave rechazada), `OPENAI_QUOTA` (saldo/cuota),
`OPENAI_RATE_LIMIT` (límite temporal), `OPENAI_ACCESS` (permisos),
`OPENAI_MODEL` (modelo no disponible), `OPENAI_REQUEST` (configuración),
`OPENAI_NETWORK`/`OPENAI_TIMEOUT` (conectividad), o un error de formato/citas.
La terminal registra solo esa categoría y el estado HTTP; nunca imprime la clave,
el texto completo del error del proveedor ni las preguntas para diagnosticarlo.

La búsqueda reconoce referencias dentro de preguntas completas, por ejemplo
«¿Qué establece el artículo 198 sobre el aguinaldo?». También elimina verbos
interrogativos comunes para que «¿Cómo se calcula el aguinaldo?» recupere el tema
sin priorizar coincidencias accidentales con «calcula». Sigue siendo búsqueda
textual y no garantiza recuperar todas las disposiciones aplicables.
