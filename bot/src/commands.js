// Slash-command definitions. Everyone sees /special; the bot checks each HUD's
// House GM and Staff itself (see access.js).

export const commands = [
  {
    name:                       'special',
    description:                'Run success tracking for a society special',
    dm_permission:              false,
    options:                    [
      {
        type:        1,
        name:        'setup',
        description: 'Set up a new GM HUD from a template',
        options:     [
          { type: 3, name: 'special', description: 'Which special', required: true, autocomplete: true },
          { type: 3, name: 'timezone', description: 'Show the sheet’s times in this zone (default: the template’s): a city, EST, UTC-5…', required: false, autocomplete: true },
          { type: 3, name: 'date', description: 'Session date for the file name, like 2026-12-12 (default: today)', required: false },
        ],
      },
      {
        type:        1,
        name:        'start',
        description: 'Post GM panels for a GM HUD',
        options:     [
          { type: 3, name: 'hud', description: 'Link to the GM HUD (only needed if none is linked here yet)', required: false },
          { type: 5, name: 'publish', description: 'Publish the HUD and pin its Progress link here for players (default: no)', required: false },
        ],
      },
      {
        type:        1,
        name:        'update',
        description: 'Bring this channel’s GM panels in line with the HUD’s GM list',
        options:     [
          { type: 3, name: 'hud', description: 'Link to the GM HUD, if none is linked here', required: false },
          { type: 5, name: 'publish', description: 'True: publish the HUD and pin its Progress link here; False: unpublish it (default: leave as is)', required: false },
        ],
      },
      {
        type:        1,
        name:        'stop',
        description: 'Close the GM panels in this channel',
        options:     [{ type: 5, name: 'unpublish', description: 'Take the HUD off the web and unpin its Progress link (default: yes)', required: false }],
      },
    ],
  },
];
