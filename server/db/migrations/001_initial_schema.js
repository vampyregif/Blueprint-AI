/**
 * @param {import('knex').Knex} knex
 */
export async function up(knex) {
  const isPostgres = knex.client.config.client === 'pg';

  await knex.schema.createTable('PROMPT_TEMPLATES', (table) => {
    table.increments('id').primary();
    table.text('title').notNullable();
    table.text('category').notNullable();
    table.text('prompt_text').notNullable();
    table.boolean('is_system_template').notNullable().defaultTo(true);
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.unique(['title', 'is_system_template']);
  });

  await knex.schema.createTable('PROJECTS', (table) => {
    table.uuid('id').primary();
    table.text('name').notNullable();
    table.text('description').notNullable().defaultTo('');
    table.integer('active_template_id')
      .nullable()
      .references('id')
      .inTable('PROMPT_TEMPLATES')
      .onDelete('SET NULL');
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('PROJECT_HISTORY', (table) => {
    table.uuid('id').primary();
    table.uuid('project_id')
      .notNullable()
      .references('id')
      .inTable('PROJECTS')
      .onDelete('CASCADE');
    table.integer('version_number').notNullable();
    table.text('action_label').notNullable().defaultTo('Snapshot');
    table.text('html_content').notNullable().defaultTo('');
    table.text('css_content').notNullable().defaultTo('');
    table.text('js_content').notNullable().defaultTo('');
    if (isPostgres) {
      table.jsonb('theme_tokens_json').notNullable().defaultTo('{}');
    } else {
      table.text('theme_tokens_json').notNullable().defaultTo('{}');
    }
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.unique(['project_id', 'version_number']);
    table.index(['project_id', 'version_number']);
  });

  await knex.schema.createTable('APP_SETTINGS', (table) => {
    table.text('setting_key').primary();
    table.text('setting_value').notNullable();
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  const defaults = [
    {
      title: 'Coding Portfolio',
      category: 'Website',
      prompt_text: 'Create a semantic, accessible portfolio website for a software developer, with an introduction, skills, featured projects, and contact section.'
    },
    {
      title: 'SaaS Landing Page',
      category: 'Website',
      prompt_text: 'Create a semantic, accessible SaaS landing page with a product value proposition, feature sections, pricing overview, and a clear call to action.'
    },
    {
      title: 'Small Business Website',
      category: 'Website',
      prompt_text: 'Create a semantic, accessible website for a small business with an introduction, services, business details, and contact information.'
    }
  ];

  for (const template of defaults) {
    const exists = await knex('PROMPT_TEMPLATES')
      .where({ title: template.title, is_system_template: true })
      .first('id');
    if (!exists) {
      await knex('PROMPT_TEMPLATES').insert({
        ...template,
        is_system_template: true
      });
    }
  }
}

/**
 * @param {import('knex').Knex} knex
 */
export async function down(knex) {
  await knex.schema.dropTableIfExists('PROJECT_HISTORY');
  await knex.schema.dropTableIfExists('PROJECTS');
  await knex.schema.dropTableIfExists('APP_SETTINGS');
  await knex.schema.dropTableIfExists('PROMPT_TEMPLATES');
}
