# Planificador de visitas

[![CI](https://github.com/GriffithFan/planificador-de-visitas/actions/workflows/ci.yml/badge.svg)](https://github.com/GriffithFan/planificador-de-visitas/actions/workflows/ci.yml)

Reparte trabajos de campo entre personas, zonas y días hábiles respetando las reglas de la
operación, y después **revisa su propio resultado** contra dieciocho invariantes.

```bash
npm install
npm run demo
```

## El problema

Armar un cronograma parece poner fechas en una planilla. No lo es. Lo difícil no es la
fecha: son las reglas que la fecha tiene que respetar, que vienen de la operación y se
contradicen entre sí.

Una ventana de un mes, treinta lugares para visitar, cuatro cuadrillas. Y entonces:

- **El territorio no se optimiza: viene dado.** Quién atiende cada zona se acordó afuera
  del planificador, por contratos y por dónde vive cada uno. Un planificador que reasigna
  territorios por su cuenta produce planes que nadie ejecuta.
- **Conviene quedarse.** Mandar a alguien 300 km el lunes, traerlo y volver a mandarlo el
  jueves cuesta dos viajes para dos días de trabajo. Si el paso por la zona se estira a
  semanas, el alojamiento deja de pagarse por noche y pasa a negociarse por mes.
- **Un trabajo grande no dura lo mismo que uno chico**, y el tamaño no son sólo los
  equipos: entran las aulas a recorrer y lo que la red dice de antemano.
- **Un sitio entero fuera de línea no es el peor caso.** Quince equipos que no responden
  casi nunca son quince equipos rotos: es la térmica o el enlace. Tratarlo como catástrofe
  reserva dos días para levantar una llave. → [`reglas/carga.ts`](src/reglas/carga.ts)
- **Los horarios de apertura deciden el volumen.** Dos trabajos de dos horas a diez cuadras
  no entran en un día si los dos abren sólo a la mañana. Una zona entera así rinde la
  mitad, y en el conteo de sitios no se ve.
- **Una permanencia de dos días que arranca un viernes termina el lunes.** En el papel son
  dos días hábiles; en la realidad son cuatro de hotel y de viáticos.
- **Cien kilómetros de un día al siguiente ya son demasiados.** Dentro de una zona, un salto
  así quiere decir que el orden de los días está mal armado: había un sitio más cerca. Al
  cambiar de zona es otra cosa y es legítimo — en la anterior no quedaba nada, así que hubo
  que manejar doscientos cincuenta kilómetros un miércoles. Eso pasa una vez por zona.
- **Lo que se junta en un día tiene que estar cerca de verdad.** La zona es una división
  administrativa: dos sitios del mismo departamento pueden estar a 90 km.
- **Hay trabajos con fecha.** Una garantía que se pasa no es un trabajo tarde: es un trabajo
  que ya no se cobra. Es lo único que le gana al orden por cercanía.
- **Nadie está disponible los veintidós días.** Vacaciones, licencias, el día de taller del
  vehículo. Y un trabajo de dos días tampoco puede saltar por encima de uno de esos días.
- **Si algo no entra, hay que decirlo.** Un plan que se declara completo nadie lo revisa.

Cada regla por separado es obvia. Juntas no: mover un trabajo para que no cruce el fin de
semana corre a todos los que venían atrás, y eso puede partir en dos el paso por una zona
que estaba a cuatrocientos kilómetros.

## Lo que hace distinto

**El plan se valida contra reglas escritas aparte del algoritmo que lo arma.**

[`src/validar/invariantes.ts`](src/validar/invariantes.ts) no sabe nada del motor: recibe
el pedido y el plan y los compara. Esa ignorancia es el punto. Un chequeo escrito dentro
del algoritmo comprueba que el algoritmo hizo lo que el algoritmo cree que hace, que es
casi siempre cierto y casi nunca útil.

No es una idea de manual: mientras escribía esto, las invariantes encontraron **cuatro
errores** en mi propio motor, y los cuatro pasaban todos los demás tests.

1. Un descarte por tipo de trabajo dejaba la agenda de esa persona vacía de punta a punta:
   treinta días sin una sola visita.
2. Un cálculo de capacidad hecho con una división tiraba sitios que sí entraban, porque la
   división no sabe dónde caen los fines de semana.
3. Un error de modelado: un sitio chico que abría en un solo turno quedaba marcado como
   "no comparte el día". Suena correcto — la otra mitad del día está cerrada — y mata
   justo la única pareja que sí funciona: uno de mañana con uno de tarde. El tamaño del
   trabajo y el horario de apertura son dos cosas distintas y estaban en el mismo campo.
4. Al juntar dos sitios en un día, si uno tenía fecha límite y el otro no, el par quedaba
   atado: cuando la fecha se pasaba, los dos salían afuera y el compañero aparecía listado
   como "no entra antes de su fecha límite" **teniendo todo el mes por delante**. Un par es
   una conveniencia del reparto, no un compromiso; ahora se deshace antes del último intento.

Las dieciocho invariantes, cada una con el problema real que evita:

| Invariante | Qué evita |
|---|---|
| Cada sitio aparece una sola vez | Visitarlo y cobrarlo dos veces, o no visitarlo nunca |
| Nada empieza ni termina en día no laborable | Una visita agendada un sábado |
| Ninguna permanencia cruza un día no laborable | Dos días de trabajo que son cuatro de hotel |
| La permanencia dice los días que ocupa | Facturar una cosa y prometer otra |
| Todo cae dentro de la ventana | Trabajo sin cronograma aprobado |
| Nadie trabaja un día que no tiene disponible | Enterarse de la licencia el lunes a la mañana |
| Nadie tiene más de dos trabajos en un día | Un tercero que no tiene dónde entrar |
| El que ocupa la jornada no comparte el día | Que la escala no esté diciendo nada |
| Los turnos se corresponden con el día | Una tarde muerta, o dos trabajos a la misma hora |
| Nadie entra en un turno en el que el sitio está cerrado | Llegar y encontrar la puerta cerrada |
| Cada visita respeta el turno fijo de esa persona para ese tipo | Dejar la obra y el mantenimiento a medias |
| La duración respeta la carga estimada | Una estimación que no sirve para presupuestar |
| Los que comparten día son de la misma zona | Cruzar la provincia en el horario del almuerzo |
| Cada trabajo lo hace alguien que lo hace y tiene esa zona | Romper un acuerdo territorial que no está en los datos |
| Nadie vuelve a una zona que ya dejó | Dos viajes y dos hoteles para el trabajo de uno |
| Nada con fecha límite se agenda después de su fecha | Un trabajo hecho que ya no se cobra |
| El resumen del plan sale de las mismas visitas | Pagar kilómetros y noches de un plan que no existe |
| No se descarta nada que todavía entraba | Declararse lleno con lugar disponible |

La demostración valida su propia salida y devuelve un código de error si algo falla, así
que `npm run demo` sirve de prueba de humo.

## Cómo está armado

El motor no es un solver. Es un reparto en siete pasos, y cada uno decide algo que el
siguiente ya da por hecho:

1. **Cuánto trabajo tiene cada sitio** → equipos, aulas y diagnóstico de red se convierten
   en puntos de carga, y la escala por tramos los convierte en días
2. **Quién atiende cada zona** → es un dato; las zonas sin dueño se reportan
3. **Cuántos días hay que doblar** → aritmética: los días no alcanzan, y cada par ahorra
   exactamente uno
4. **Qué dos sitios van juntos** → el par más cercano de la zona, entre los de turnos
   compatibles
5. **En qué orden se recorre la zona** → lo que vence primero; el resto, encadenado por
   cercanía al punto anterior
6. **En qué día cae cada bloque** → *first fit* sobre los días hábiles de esa persona,
   **zona por zona**, de la más lejana a la más cercana y sin volver atrás
7. **Qué hacer con lo que sobró** → se deshacen los pares y cada sitio prueba de nuevo,
   contra los días libres del tramo y contra los que todavía admiten compañía

### Por qué zona por zona

Es la decisión que define el plan. Si los bloques se ordenan sólo por fecha, el calendario
sale impecable y la persona termina yendo tres veces a la misma zona en el mes. Recorriendo
zona por zona, de la más lejana a la más cercana, cada paso por una zona es uno solo y lo
más largo posible: eso es lo que convierte un hotel por noche en un alquiler por mes. Y el
orden importa porque si algo se corre al final de la ventana, lo que queda sin hacer es lo
que está a una hora del depósito, no lo que está a seis.

Dentro de la zona el orden tampoco es libre: se encadena por el vecino más cercano, para
que moverse de un día al siguiente sean veinte kilómetros y no ciento ochenta. No es la
ruta óptima — eso es el viajante de comercio — pero resuelve lo que importa. Lo único que
le gana a esa cadena es una fecha límite.

El plan devuelve esos pasos como **estadías** (un renglón por viaje, con días corridos,
jornadas y distancia), los **saltos** entre trabajos consecutivos, y un **costo** en
kilómetros, noches fuera y jornadas. No hay precios: los precios cambian todos los meses y
no son del dominio. Multiplicar por la tarifa es de quien paga.

### Por qué no un solver de restricciones

Daría el óptimo, pero el óptimo de qué. Acá no hay una función de costo que la operación
pueda escribir: hay una lista de cosas que no pueden pasar y un orden de lectura que el
plan tiene que respetar para que alguien lo pueda seguir en una planilla. Un reparto en
pasos se explica frente a quien lo va a ejecutar; un óptimo de 0,3 km menos, no.

### Lo que el plan avisa en vez de resolver

Hay cosas que no son errores del plan sino del pedido, y el planificador no debería
taparlas eligiendo por su cuenta:

- una estadía corta en una zona lejana, cuando no hay más caudal cargado ahí — medida
  contra el mínimo de **esa persona**, porque quien vive en la zona no está haciendo
  ningún viaje y con un solo número sus avisos taparían los de los que sí viajan;
- un salto de más de cien kilómetros que **no** cambia de zona, o el del mediodía entre dos
  trabajos del mismo día, que sale de la jornada y no del viaje;
- una persona que termina con días hábiles sin trabajo, porque su zona no da para completar
  la semana a su ritmo;
- los sitios cuya duración se estimó sin un diagnóstico utilizable, para que nadie lea esa
  duración como una medición.

### Decisiones que podrían haber sido otras

- **El emparejamiento es voraz, no óptimo.** Lo correcto sería un emparejamiento de peso
  mínimo (Blossom); con decenas de sitios por zona la diferencia son unos pocos kilómetros.
  Hay un test que documenta un caso donde el voraz pierde, para que quede claro que es una
  decisión y no un descuido.
- **Una zona que la persona nunca llegó a visitar no se parcha con un día suelto.** Sería
  llenar un viernes libre a costa de un viaje entero por un solo trabajo, que es justo lo
  que el plan intenta evitar. El sitio sale listado como no ubicado, con el motivo.
- **Un par de más de cien kilómetros se arma igual, y se avisa.** Podría prohibirse, pero
  el par sólo existe cuando los días no alcanzan: prohibirlo no acerca los dos sitios,
  deja uno sin agendar. Es mejor un día con dos horas de ruta que un trabajo que no se hizo
  — pero quien arma el pedido tiene que verlo, no descubrirlo en la ruta.
- **Una fecha límite da vuelta el orden de las zonas.** Es un peor plan en kilómetros y el
  correcto igual: se puede negociar un viaje de más, no una garantía vencida.
- **El turno fijo por tipo de trabajo se aplica también a los trabajos de varios días.** Si
  una cuadrilla hace obra sólo de mañana, una obra de cinco días son cinco mañanas y las
  tardes quedan libres. Es lo que la política dice, y el aviso de caudal lo deja a la vista
  en vez de disimularlo.
- **Las fechas son días del calendario, no instantes.** Toda la aritmética usa UTC: con
  fechas locales, un plan generado a las 22h en Buenos Aires arranca un día antes que el
  mismo plan generado en Madrid.
- **Las distancias se comparan con una tolerancia de un metro.** Dos pares que en el papel
  están a la misma distancia salen a `11.119492664455873` y `11.119492664456201`; sin
  tolerancia, cuál gana depende del último bit y el plan cambia al reordenar la entrada.
- **La escala se valida al cargarla.** Una escala con un hueco produce planes que parecen
  correctos hasta que aparece el sitio que cae justo en el hueco.
- **El depósito es un parámetro, no una constante.** Las distancias se miden contra él, y
  cada persona puede declarar su propia base: un contratista que vive en la zona no está
  haciendo ningún viaje largo, y medirlo contra el depósito lo mostraría como el peor caso
  del plan siendo el mejor.

## De dónde sale

De operar cronogramas de visitas técnicas de verdad, donde estas reglas me costaron
errores concretos: un trabajo de dos días que arrancaba un viernes, una tarde entera libre
porque un turno estaba mal copiado de otra región, un plan que se declaraba completo con
veinte mañanas sin usar.

Los datos de este repo son **sintéticos** y se generan con un azar sembrado
([`src/datos/ejemplo.ts`](src/datos/ejemplo.ts)): el ejemplo da siempre el mismo plan y por
eso sirve de caso de prueba. No hay ningún dato real acá, y el depósito del ejemplo es un
punto redondeado del conurbano, no una dirección.

## Uso

```ts
import { planificar, validar, reporte } from "planificador-de-visitas";

const pedido = {
  sitios,        // id, zona, equipos, aulas, abre, lat, lon, tipo, diagnostico, venceEl
  tecnicos,      // qué tipos hace, qué zonas tiene, su base, sus días no disponibles,
                 // su estadía mínima y el turno fijo que le da a cada tipo
  ventana,       // desde, hasta, feriados
  escalas,       // una por tipo: tramos de carga → días y si comparte el día
  deposito,      // { lat, lon }: desde acá se miden las distancias
  preferencias,  // opcional: estadiaMinimaEnDias, kmQueJustificanQuedarse,
                 //           kmEntreDiasSeguidos
};

const plan = planificar(pedido);

const problemas = validar(pedido, plan);
if (problemas.length > 0) console.error(reporte(problemas));
```

El plan devuelve seis cosas: las `visitas`, los sitios que **no** entraron con el motivo
(`sinUbicar`), las `estadias` —un renglón por viaje—, los `saltos` entre trabajos
consecutivos, el `costo` en kilómetros/noches/jornadas, y los `avisos`, que no invalidan
nada pero conviene leer antes de mandarlo.

```bash
npm run demo              # 30 sitios, semilla por defecto
npm run demo -- 60 3      # 60 sitios, semilla 3
npm test                  # 144 tests
npm run type-check
npm run lint
```

## Licencia

MIT.
