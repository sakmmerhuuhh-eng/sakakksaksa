# Исследование анимаций казино-интерфейса — v16

1. **60 FPS:** браузеру нужно укладываться примерно в 16,7 мс на кадр; для движения предпочтительны `transform` и `opacity`, а layout/paint-свойства лучше не анимировать. [web.dev — Animations guide](https://web.dev/articles/animations-guide)
2. **Слои:** `will-change` применять точечно перед движением и снимать после него; чрезмерное продвижение элементов в отдельные слои расходует память. [GSAP — Performance](https://github.com/greensock/gsap-skills/blob/main/skills/gsap-performance/SKILL.md)
3. **Слоты:** вертикальная лента символов, последовательная остановка барабанов и короткое торможение дают понятное ощущение механического автомата. [SlotJS](https://github.com/Danziger/slotjs)
4. **Motion blur:** `filter: blur()` полезен как короткий акцент, но его не стоит держать на больших поверхностях: на некоторых мобильных движках это может быть дорого. [SlotJS notes](https://github.com/Danziger/slotjs)
5. **3D-монета:** `perspective`, `preserve-3d` и `backface-visibility` формируют две стороны; вложенный слой позволяет отделить вращение от других эффектов. [CSS 3D coin](https://webdevpuneet.com/ui-snippets/coin-flip/)
6. **Dice/Mines:** короткий flip с небольшим overshoot и статичной финальной позой читается лучше длинной непрерывной анимации. [CSS 3D transforms](https://www.the-art-of-web.com/css/3d-transforms/)
7. **Crash:** canvas + `requestAnimationFrame` подходят для непрерывной кривой; время следует считать от `performance.now()`, а не накапливать по кадрам.
8. **Crash trail:** несколько небольших точек позади маркера визуально дают шлейф без создания десятков DOM-узлов.
9. **Победа:** короткая вспышка суммы и ограниченный burst дают обратную связь, не перегружая экран постоянными частицами.
10. **Частицы:** `canvas-confetti` даёт настройки `particleCount`, `gravity` и `disableForReducedMotion`; число частиц и время жизни следует ограничивать. В этой версии выбран собственный canvas-рендерер, поэтому зависимость не загружается. [canvas-confetti README](https://github.com/catdad/canvas-confetti/blob/master/README.md)
11. **Тайминги:** для UI-переходов практичен диапазон около 120–180 мс, для flip — 300 мс, для более заметных игровых действий — около 900–1100 мс; конкретные значения проверяются на целевых устройствах.
12. **Easing:** для игрового броска уместен быстрый разгон и выраженное замедление (`cubic-bezier(.15,.85,.25,1)`); для баланса используется `cubic-bezier(.2,.8,.2,1)`.
13. **Telegram haptics:** Telegram разделяет `impact` и `notification`; виброотклик вызывается только по игровому событию, не на каждом кадре. [Telegram Mini Apps — Haptic Feedback](https://docs.telegram-mini-apps.com/platform/haptic-feedback)
14. **Скрытие вкладки:** `visibilitychange` + `document.hidden` позволяют останавливать лишнюю работу; браузеры обычно также приостанавливают `requestAnimationFrame` в фоне. [MDN Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API). **Мобильная адаптация:** Mini App должен учитывать маленькие экраны и слабые Android-устройства; 60 FPS нельзя объявлять подтверждённым без профилирования на реальном телефоне. [Telegram Mini Apps — design](https://github.com/rustammdev/telegram-mini-apps-docs/blob/main/designing-mini-apps.md)
15. **Библиотеки:** GSAP не нужен для этих сценариев — CSS и `requestAnimationFrame` покрывают нужные переходы; canvas-confetti также не добавлен, чтобы не вводить лишнюю зависимость.

## Принятые решения

- Визуальная палитра: фон `#0b0e14`, панели `#141922`, акцент `#22d3a6`, проигрыш `#ef4444`, золото — для jackpot.
- Иконки игровых элементов вынесены в один inline SVG sprite в `app/static/index.html`.
- Снег и его переключатель сохранены; декоративная снежинка поверх казино-hero отключена, чтобы не конфликтовать с новым стилем.
- Звук выключен по умолчанию; состояние переключателя сохраняется локально.
- Дополнительные библиотеки не подключались.
