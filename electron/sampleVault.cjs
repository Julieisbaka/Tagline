// All evidence is fictional placeholder text for demonstration only.
const text = (value) => ({ type: 'text', text: value });
const paragraph = (value) => ({ type: 'paragraph', content: [text(value)] });
const heading = (value, level = 1) => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
const link = (target) => ({
  type: 'paragraph',
  content: [{ type: 'wikiLink', attrs: { target } }],
});
const card = (claim, citation, evidence) => ({
  type: 'card',
  content: [
    heading(claim, 4),
    { type: 'citation', content: [text(citation)] },
    paragraph(evidence),
  ],
});
const document = (tags, content) =>
  JSON.stringify(
    {
      type: 'tagline-document',
      version: 1,
      metadata: { tags },
      content: { type: 'doc', content },
    },
    null,
    2
  ) + '\n';

const SAMPLE_VAULT = {
  'Welcome.tagdoc': document(
    [],
    [
      heading('Welcome to Tagline'),
      paragraph(
        'A local-first workspace for policy debate prep. Notes are structured JSON documents on disk. All sample evidence is fictional.'
      ),
      heading('Writing and reading', 2),
      paragraph(
        'Use Visual mode for formatted editing, JSON source for the document tree, and Read mode to review. Split view shows a live preview, and Properties lets you edit metadata. Insert card and Insert citation add structured debate content.'
      ),
      paragraph(
        'F4-F7 apply debate headings, F8 bolds citations, F9 underlines, F10 emphasizes, F11 highlights, and F12 clears formatting.'
      ),
      heading('Connected research', 2),
      paragraph(
        'Use wiki links to connect notes, search to find evidence, and the graph to explore your vault. Add tags in document metadata.'
      ),
      link('Affirmative/1AC - Grid Plan.tagdoc'),
      link('Negative/DA - Politics.tagdoc'),
      heading('Round preparation', 2),
      paragraph(
        'Create flows and canvases from the sidebar. Use the Timer panel for speeches and preparation time. Save reusable JSON documents in Templates and use {{cursor}} to place the caret when inserting a template.'
      ),
    ]
  ),
  'Affirmative/1AC - Grid Plan.tagdoc': document(
    ['aff'],
    [
      heading('1AC - Grid Plan'),
      heading('Plan', 2),
      paragraph(
        'The United States federal government should substantially increase its investment in electric grid cybersecurity.'
      ),
      heading('Advantage 1 - Grid Resilience', 2),
      card(
        'Grid attacks are rising',
        'Example 24 - Jane Example, Fictional Energy Institute, Placeholder Grid Study, 2024',
        'Fictional example: utilities lack the resources to defend against sophisticated actors without federal investment.'
      ),
      link('Blocks/AT - States CP.tagdoc'),
    ]
  ),
  'Negative/DA - Politics.tagdoc': document(
    ['neg', 'da'],
    [
      heading('DA - Politics'),
      card(
        'Uniqueness - the bill passes now',
        'Hypothetical 24 - Fake Reporter, Pretend News, 2024',
        'Fictional example: leadership is confident the bill will pass this session.'
      ),
      card(
        'Link - the plan drains political capital',
        'Invented 24 - Some Analyst, Mock Journal, 2024',
        'Fictional example: fights over grid spending consume the capital needed for the bill.'
      ),
    ]
  ),
  'Negative/CP - States.tagdoc': document(
    ['neg', 'cp'],
    [
      heading('CP - States'),
      heading('Text', 2),
      paragraph(
        'The fifty states and all relevant territories should substantially increase their investment in electric grid cybersecurity.'
      ),
      card(
        'States solve',
        'Model 22 - A. Model, Example Federalism Quarterly, 2022',
        'Fictional example: states have successfully led on grid security in the past.'
      ),
      link('Blocks/AT - States CP.tagdoc'),
    ]
  ),
  'Blocks/AT - States CP.tagdoc': document(
    ['aff', 'blocks'],
    [
      heading('AT - States CP'),
      heading('2AC', 2),
      paragraph('Permutation: do both. Review uniformity and coordination arguments.'),
      card(
        'States cannot coordinate',
        'Example 21 - Q. Example, Sample Law Review, 2021',
        'Fictional example: fragmented state efforts leave gaps attackers exploit.'
      ),
      link('Affirmative/1AC - Grid Plan.tagdoc'),
    ]
  ),
  'Opponents/Example HS AB.tagdoc': document(
    ['opponent'],
    [
      heading('Example HS AB'),
      paragraph('Fictional opponent notes.'),
      link('Affirmative/1AC - Grid Plan.tagdoc'),
      link('Negative/CP - States.tagdoc'),
    ]
  ),
  'Flows/Round 1.flow': JSON.stringify(
    {
      version: 2,
      sheets: [
        {
          name: 'Case',
          columns: ['1AC', '1NC', '2AC', 'Block', '1AR', '2NR', '2AR'],
          rows: [
            [
              'Adv 1 - Grid resilience',
              'No impact - grid is resilient',
              'Extend Example - attacks rising',
              '',
              '',
              '',
              '',
            ],
            ['Solvency - fed key', 'States solve', 'Perm do both', '', '', '', ''],
          ],
        },
        {
          name: 'Politics DA',
          columns: ['1NC', '2AC', 'Block', '1AR', '2NR', '2AR'],
          rows: [
            ['Uniqueness - bill passes now', 'Non-unique - bill already dead', '', '', '', ''],
            ['Link - plan costs capital', 'No link - plan is popular', '', '', '', ''],
          ],
        },
      ],
    },
    null,
    2
  ),
};

module.exports = { SAMPLE_VAULT };
