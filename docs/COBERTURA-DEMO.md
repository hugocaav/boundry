# Qué cubre Boundry y cómo se comprueba

> **Historical / documento histórico.** Describe Boundry 0.2.x y se conserva como se escribió. El comportamiento actual está en `ARCHITECTURE.md` y `FILE-PROTECTION.md`.

El objetivo es detectar categorías de datos dentro del cuadro normal de ChatGPT, sin depender de que el usuario escriba una frase exacta. Ningún resultado de pruebas demuestra que todos los secretos posibles puedan reconocerse.

| Categoría | Cobertura actual                                                                                                                                                            | Límite relevante                                                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SSN       | Formato con guiones; número compacto o separado con contexto SSN/seguro social cercano, antes o después; español/inglés, JSON, comillas y varias formas de dígitos Unicode. | Un número compacto de nueve dígitos sin contexto puede ser una factura. Se conserva esa distinción. El contexto tiene un límite de 80 caracteres UTF-16, no atraviesa límites de oración y no se asocia a través de otros números. Solo se comprueba estructura, no identidad real. |
| Token     | Familias conocidas, JWT, asignaciones explícitas en español/inglés y cadenas largas variadas bajo la heurística configurada.                                                | Un secreto corto, sin etiqueta o con un formato desconocido puede escapar. La heurística puede producir falsos positivos.                                                                                                                                                           |
| Email     | Direcciones literales, subdominios, signos permitidos en la parte local y caracteres internacionales.                                                                       | Formas ofuscadas como `nombre [arroba] dominio` quedan fuera. Advertir no impide que el usuario confirme un envío.                                                                                                                                                                  |

La revisión combina cuatro niveles:

1. Una matriz determinista cruza estructuras de frase, formatos, idiomas, comillas, JSON y Unicode. Incluye ejemplos sensibles y ejemplos normales que deben pasar.
2. Cada caso comprueba también la redacción exacta: se elimina el valor y se preserva el texto restante. Se revisan datos repetidos y mezclas de categorías.
3. Las pruebas de navegador comprueban los cuerpos recibidos, el consentimiento, los borradores y los cambios de conversación. Usan un editor controlado que modela la estructura observada de ChatGPT.
4. Las comprobaciones en Edge se registran aparte por compilación. Se observan solicitudes de mensajes ficticios; una respuesta visual o una suite local aprobada no certifica por sí sola el flujo real.

La versión 0.2.2 pasó 282 pruebas de lógica/integración y 35 de navegador. Dentro de ellas hay 132 casos adicionales de la matriz de variaciones. Son pruebas de desarrollo diseñadas para este producto, no una medición independiente de precisión en producción. El corpus de evaluación conserva un fallo conocido: un token corto sin etiqueta.

El alcance del envío cubre únicamente el compositor reconocido. Los adjuntos, la voz, la edición de mensajes anteriores, el autoguardado y canales desconocidos no quedan garantizados. La compilación 0.2.2 también pasó los casos de regresión seleccionados en el Edge personal, comprobando solicitudes reales y respuestas normales. El detalle está en `LIVE-DEMO-RESULTS.md`; ese resultado no amplía los límites indicados arriba.
