# Frontmatter

Certain frontmatter properties within the character sheet aid in component rendering.

## Example

```yaml
---
proficiency_bonus: 3
level: 5
---
```

## Configuration

| Property            | Type   | Default | Description                                                                                                                                                                                    |
| ------------------- | ------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proficiency_bonus` | Number | 2       | Sets your character's proficiency bonus used in skill, spell, and weapon calculations                                                                                                          |
| `level`             | Number | —       | Character level, auto-calculates proficiency bonus if not explicitly set                                                                                                                       |
| `character_file`    | String | —       | Link to another note with the ability scores and proficiency, e.g. `"[[My Character]]"`. Used by [spell components](/character-sheet/spell-components) and [weapons](/character-sheet/weapons) |

### Auto-calculation

When `level` is provided in frontmatter but `proficiency_bonus` is not explicitly set, the proficiency bonus will be automatically calculated based on D&D 5e rules:

- Levels 1-4: +2
- Levels 5-8: +3
- Levels 9-12: +4
- Levels 13-16: +5
- Levels 17-20: +6
