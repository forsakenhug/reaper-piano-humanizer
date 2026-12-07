# Como usar o Piano Humanizer

1. Baixe [Piano Humanizer.lua](https://raw.githubusercontent.com/forsakenhug/reaper-piano-humanizer/main/Piano%20Humanizer.lua) e salve em uma pasta fixa. Se quiser usar a do REAPER: **Options → Show REAPER resource path in explorer/finder → Scripts**.
2. Abra um item MIDI com dois cliques. Em **Actions → Show action list**, troque a seção para **MIDI Editor** e vá em **New action → Load ReaScript**. Escolha o arquivo Lua.
3. Selecione as notas que quer mexer. Se não selecionar nenhuma, ele trabalha nas notas não silenciadas do take aberto.
4. Execute a ação **Piano Humanizer.lua**. Comece com **ballad**, intensidade **65**, seed **2026** e pedal **0**. Ouça e use **Ctrl+Z** pra comparar. Antes de testar outro valor, desfaça a primeira aplicação pra não somar os efeitos.

**Perfil:** `ballad` pra um piano cantado, `classical` pra algo mais sutil, `romantic_virtuoso` pra corridas mais dramáticas, `jazz` pra swing.

**Intensidade:** de 0 a 150. Mais alto não é necessariamente melhor.

**Seed:** número inteiro que permite repetir o mesmo resultado com o mesmo MIDI e os mesmos ajustes.

**Pedal (CC64):** deixe em **0** pra preservar o seu sustain. Use **1** só se quiser substituir os dados de sustain nos canais processados e estiver editando o take inteiro, sem notas silenciadas.

**[Ouvir antes](https://raw.githubusercontent.com/forsakenhug/reaper-piano-humanizer/main/demo/Before.mp3) · [Ouvir depois](https://raw.githubusercontent.com/forsakenhug/reaper-piano-humanizer/main/demo/After.mp3)**. Os dois áudios usam o mesmo timbre de piano e têm volume percebido equivalente.

Pra comparar no REAPER, importe [Before.mid](../demo/Before.mid) e [After.mid](../demo/After.mid), coloque o mesmo piano nos dois e use o solo das pistas alternadamente. Os exemplos não precisam de Pianoteq pra abrir, mas precisam de algum instrumento de piano pra tocar.

## Testar no navegador

[Abra o estúdio do Piano Humanizer](https://forsakenhug.github.io/reaper-piano-humanizer/) e carregue um MIDI. Se não tiver um arquivo à mão, use **Load demo**. Com o foco no piano roll, pressione **A** para alternar entre **Original** e **Humanized** sem voltar ao início. Se o foco estiver num controle do player, como o seletor **Window**, use os botões **Original** e **Humanized** para comparar.
