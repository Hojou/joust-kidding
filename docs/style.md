# Style

How Joust Kidding looks. Read it before you make or change a model, a picture, a map or the light.

## Direction

A chunky, carved **board-game piece**: low-poly and matte, inspired by the first For The King (2018) and never copied from it. Big simple shapes carry the character. When a detail needs a closer look to be noticed, make it bigger or leave it out.

- **Facets:** few, large and flat-shaded. No textures and no outlines.
- **Edges:** belts, trim and plates are raised shapes, not painted on.
- **Round things** have 6 to 12 sides.

## The world these models live in

The goal is a **map much larger than the screen, covered by fog of war**. Today's 7 by 7 board, always fully visible, is a test board. The final zoom is undecided. So:

- Judge a model by its tile and its neighbours, both close up and far away, never by its pixel size on today's board.
- Expect many kinds of ground. A character must stand out through its own light and dark parts, so its colours are never tuned to one ground.

## Size

1 tile is 1 by 1 unit. These two rules hold for every character:

- **The ready pose fits the tile,** with equipment.
- **A strike reaches the middle of the next tile.** The body lunges to get there and then returns.

The Warrior is **1.0 unit tall** to the top of the helmet. The crest rises above that.

## Warrior

![The approved Warrior](style/warrior.jpg)

The approved target. [All sides](style/warrior-views.jpg) help with building; where they disagree, the picture above wins. The back view there is missing the shield.

| Part | Share of the height, about |
| --- | --- |
| Helmet, height | 37% |
| Helmet, width | 30% |
| Shoulders, width | 67% |
| Shield, across | 50% |
| Crest above the helmet | 15% |

Sword and shield are [separate models](style/sword-and-shield.jpg), held in the hands. The sword is four plain shapes: blade with one centre ridge, straight guard, grip and pommel.

## Colours

| Part | sRGB |
| --- | --- |
| Steel: helmet, blade, guard, pommel, shield boss | `#A9B2BF` |
| Leather: belt, gloves, boots, sword grip | `#694736` |
| Trousers | `#4A3429` |
| Cream: sleeves | `#EBDFC8` |
| Ochre: trim, shield rim | `#DFA53A` |
| Dark: eye slit | `#1C2130` |
| Team colour: tunic, crest, shoulder plates, shield board | yours `#2B62B5`, rivals `#B92F35` |

The team colour is its own material, named `Team`, so the game can change it. Ochre and steel stay the same for everyone and keep team colour and ground apart.

## Light

One warm sun from the upper left and a purple fill, so shadows turn purple, never grey or black. In three.js this looked right: sun `#FFE6BD` at 3.9, ambient `#9D94E0` at 1.5, with matte `MeshLambertMaterial`. Blur, glow and layers of fog threaten 60 FPS ([ADR 0002](adr/0002-lightweight-web-stack-for-vdi-accessibility.md)).

## Still open

- Ground, walls and the colours of each map. Sandstone is only the first test material.
- How tile markers and on-screen text look on lighter ground. Today's were made for a dark board.

Where this comes from: [the decision and its prototypes](https://github.com/Hojou/home-repo/issues/38).
