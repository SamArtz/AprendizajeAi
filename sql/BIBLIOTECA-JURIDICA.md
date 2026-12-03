# Biblioteca jurídica de prueba

El importador carga documentos por separado y conserva sus versiones. PostgreSQL
registra cada versión como pendiente de revisión. El piloto permite búsqueda
documental y la generación con IA sigue sujeta a su configuración.

Desde la raíz del proyecto, conserva estos dos archivos locales:

- `datos-juridicos/leyes/codigo-trabajo.json`
- `datos-juridicos/fragmentos/codigo-trabajo.json`

Usa las mismas credenciales `.env` de Adaptia (`DATABASE_URL` o `PGHOST`,
`PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`). No subas credenciales a GitHub.
No se requiere instalar Python adicionalmente para la importación: usa Node y
las dependencias existentes del proyecto. Si faltan, ejecuta `npm ci`.

Primero valida sin conectarte a PostgreSQL:

```powershell
npm run db:juridica -- --validar
```

Después carga:

```powershell
npm run db:juridica
```

El script ejecuta automáticamente `sql/biblioteca-juridica.sql`; no es necesario
pegar SQL en DBeaver. Crea el esquema `biblioteca_juridica` y conserva el JSON
original completo, las notas y fuentes, los artículos y los fragmentos. No
modifica usuarios ni lecciones. Repetir los mismos archivos no duplica la versión;
si el contenido cambia, conserva una versión nueva sin borrar la anterior.
Cualquier fallo durante la transacción revierte esa carga completa.

Comprueba los resultados en DBeaver:

```sql
SELECT v.id, v.titulo, v.edicion, v.estado_revision, v.habilitada_consultas,
       (SELECT count(*) FROM biblioteca_juridica.articulos a
        WHERE a.version_id = v.id) AS articulos,
       (SELECT count(*) FROM biblioteca_juridica.fragmentos f
        WHERE f.version_id = v.id) AS fragmentos
FROM biblioteca_juridica.versiones v
ORDER BY v.id;
```

Para los archivos iniciales revisados: 641 artículos, 699 fragmentos,
`estado_revision = 'pendiente'`, `habilitada_consultas = false`.

Verificado en una base temporal PGlite: carga completa, repetición sin duplicados,
rollback tras fallo intermedio y conservación de tablas ajenas. Esto no prueba
la conectividad ni los permisos de tu instancia PostgreSQL: la primera carga
local los comprueba. Pendientes: cotejo visual de tablas, verificación de reformas,
URL oficial de procedencia y evaluación jurídica. Esta etapa no requiere clave
API, embeddings ni `pgvector`.

## Búsqueda documental de prueba

```powershell
npm run juridica:buscar -- "vacaciones"
npm run juridica:buscar -- "aguinaldo"
npm run juridica:buscar -- "despido"
npm run juridica:buscar -- "artículo 198"
```

Este comando es solo una herramienta interna por terminal, sin API pública ni IA.
Consulta únicamente la última versión importada del Código de Trabajo, aunque
esté pendiente, y muestra su estado de revisión. No cambia la habilitación para
consultas. Devuelve hasta cinco fragmentos por relevancia textual, con artículo
y páginas del PDF; una referencia exacta devuelve todas las partes de ese artículo.
Prueba primero palabras clave: aún no hay búsqueda semántica, sinónimos ni
interpretación jurídica de preguntas. Coincidencias parciales pueden ser irrelevantes;
la ausencia de resultados no demuestra ausencia de una norma. Las notas legales
están conservadas en la versión, pero aún no forman parte de esta búsqueda: no
usar los resultados como respuesta jurídica vigente.

## Ley especial de lavado de activos

El Decreto 426 (Diario Oficial n.º 190, tomo 449, del 9 de octubre de 2025) se
carga como documento propio. El artículo 61 contiene la derogatoria de la ley
del Decreto 498. Los decretos 568, 749, 774, 777, 104 y 844 se incorporan como
antecedentes históricos independientes y se consultan en modo documental.

```sh
npm run db:juridica -- --lavado --validar
npm run db:juridica -- --lavado
```

El asistente busca en los documentos importados. En una referencia como
«artículo 61 del Decreto 426», el número de decreto acota la búsqueda. Cada cita indica el documento, el artículo
y la página del PDF original (LN7 para el Decreto 426). Los antecedentes tienen
su propio PDF y numeración. La importación registra los datos del Diario
Oficial y el SHA-256 de cada PDF entregado. El catálogo también incluye el Código
de Trabajo si ya se importó en la misma base.
