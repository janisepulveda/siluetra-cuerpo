# siluetra · cuerpo

*¿qué forma tiene una palabra?*

versión de [siluetra](https://github.com/janisepulveda/siluetra) para dibujar con la mano frente a la cámara. el trazo se vuelve texto, queda un momento, se dispersa y se borra.

## gesto

- junta el pulgar y el índice, como quien toma un lápiz: escribe
- abre los dedos: suelta el trazo
- con la mano abierta, un anillo se cierra a medida que los dedos se acercan
- funcionan dos manos a la vez
- sin cámara, se dibuja con el mouse o la pantalla táctil

## teclas

- `k` calibrar: mueve la mano pellizcando hasta donde alcances, esa zona pasa a ser toda la pantalla
- `r` volver al espacio por defecto
- `c` limpiar todo
- `s` guardar png
- `f` pantalla completa
- `d` vista de la cámara para calibrar

## parámetros

- `?debug` vista de la cámara con la medida del pellizco
- `?texto=...` cambia el texto
- `?liviano` modelo de mano liviano (raspberry pi)

## correr localmente

```
python3 servir.py
```

y abrir http://localhost:8001. todo corre local: el modelo de la mano está en `hands/`.

## créditos

detección de manos con [mediapipe hands](https://github.com/google-ai-edge/mediapipe) (apache 2.0). los archivos de `hands/` mantienen esa licencia.

## licencia

MIT — libre para usar, modificar y redistribuir con atribución.
