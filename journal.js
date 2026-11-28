(() => {
  'use strict';
  const periods = {
    q1: '1-я четверть', q2: '2-я четверть', q3: '3-я четверть', q4: '4-я четверть',
    h1: '1-е полугодие', h2: '2-е полугодие', year: 'Год'
  };
  const quarters = ['q1', 'q2', 'q3', 'q4'];
  const periodQuarters = { h1: quarters.slice(0, 2), h2: quarters.slice(2), year: quarters };
  const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const escape = (value = '') => String(value ?? '').replace(/[&<>"']/g,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const option = (value, label, selected) =>
    `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`;
  const message = (error) => {
    if (error.code === '23505') return 'Итоговая оценка за этот период уже есть. Открой её для изменения.';
    if (error.code === '22023') return 'Код класса недействителен. Запроси актуальный код у учителя.';
    if (error.message === 'Confirmed email required') return 'Подтверди электронную почту, чтобы отправить заявку.';
    if (error.code === '42501') return 'У аккаунта нет доступа к этому действию.';
    if (['PGRST202', 'PGRST205', '42P01'].includes(error.code)) return 'Журнал ещё не подключён к базе.';
    if (['22008', '23514', '23502'].includes(error.code)) return 'Проверь заполненные поля и даты.';
    return 'Не удалось выполнить действие. Проверь подключение и повтори попытку.';
  };
  const read = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  };
  const rows = async (query) => {
    const result = [];
    for (let offset = 0; ; offset += 200) {
      const page = await read(query().range(offset, offset + 199));
      result.push(...page);
      if (page.length < 200) return result;
    }
  };
  const changed = async (query, field) => {
    if (!await read(query.select(field).maybeSingle())) throw { code: '42501' };
  };

  window.mountSchoolJournal = ({ client, openAuth, iso, fmt }) => {
    const root = document.querySelector('#schoolJournal');
    const planner = document.querySelector('#plannerView');
    const plannerTab = document.querySelector('#plannerTab');
    const journalTab = document.querySelector('#journalTab');
    const dialog = document.querySelector('#journalDialog');
    const dateLabel = (value) => fmt(value, { day: 'numeric', month: 'short', year: 'numeric' });
    const today = () => iso(new Date());
    const action = (label, name, id = '', extra = '') => `<button type="button" class="j-action ${extra}"
      data-j-action="${name}" data-id="${escape(id)}">${label}</button>`;
    let user = null, teacher = false, classes = [], memberships = [], classId = '';
    let members = [], homework = [], progress = [], grades = [], studentId = '';
    let panel = 'homework', period = 'year', signedInKnown = !client, busy = false, feedback = '';
    let loadVersion = 0, sessionVersion = 0;

    const activeClass = () => classes.find(row => row.id === classId);
    const teaching = () => teacher && activeClass()?.teacher_id === user?.id;
    const myMembership = (id) => memberships.find(row => row.class_id === id);

    function selectView(showJournal) {
      root.hidden = !showJournal;
      planner.hidden = showJournal;
      plannerTab.setAttribute('aria-pressed', String(!showJournal));
      journalTab.setAttribute('aria-pressed', String(showJournal));
      if (showJournal) {
        root.focus();
        if (user) refresh();
        else render();
      }
    }
    plannerTab.onclick = () => selectView(false);
    journalTab.onclick = () => selectView(true);

    function render() {
      const status = `<p class="j-copy" role="status">${escape(feedback)}</p>`;
      if (!user) {
        root.innerHTML = `<section class="panel j-stack"><h2>Школьный журнал</h2>
          <p class="j-copy">${signedInKnown ? 'Войди, чтобы открыть домашние задания и оценки.' : 'Проверяем вход…'}</p>
          ${signedInKnown ? `<div>${action('Войти', 'auth')}</div>` : ''}</section>`;
        return;
      }
      const current = activeClass();
      const owner = teaching();
      const access = current && (owner || myMembership(current.id)?.state === 'active');
      root.innerHTML = `<section class="panel j-stack"${busy ? ' aria-busy="true"' : ''}>
        <div class="j-row j-between"><div><h2>Школьный журнал</h2>
          <p class="j-copy">${owner ? 'Учитель' : access ? 'Ученик' : 'Классы и заявки'}</p></div>
          <div class="j-row">${action('Вступить по коду', 'join')}
            ${teacher ? action('Создать класс', 'create') : ''}${action('Обновить', 'refresh')}</div></div>
        ${classes.length ? `<label>Класс <select id="jClass">${classes.map(row => option(row.id,
          `${row.name} · ${row.school_year}/${row.school_year + 1}${row.teacher_id === user.id ? ' · учитель' : ''}`, classId)).join('')}</select></label>` : ''}
        ${status}
        ${!current && !busy && !feedback ? '<p class="j-copy">Классов пока нет. Чтобы присоединиться, попроси код у учителя.</p>' : ''}
        ${!current && memberships.some(row => row.state === 'rejected') ?
          '<p class="j-copy">Одна из заявок отклонена. Если это ошибка, обратись к учителю.</p>' : ''}
        ${current && !access ? '<p class="j-copy">Заявка отправлена. После подтверждения здесь появятся задания и оценки.</p>' : ''}
        ${access ? `<nav class="j-row" aria-label="Разделы журнала">
          ${[['homework', 'Домашние задания'], ['grades', owner ? 'Оценки класса' : 'Мои оценки'],
            ...(owner ? [['members', 'Ученики']] : [])].map(([key, label]) =>
            `<button type="button" class="j-action" data-j-action="section" data-id="${key}"
              aria-pressed="${panel === key}">${label}</button>`).join('')}</nav>` : ''}
        </section>${access && !busy ? renderPanel(owner) : ''}`;
    }

    function renderPanel(owner) {
      if (panel === 'members' && owner) return renderMembers();
      if (panel === 'grades') return renderGrades(owner);
      return renderHomework(owner);
    }

    function renderMembers() {
      const stateLabels = { active: 'В классе', pending: 'Ожидает подтверждения', rejected: 'Доступ закрыт' };
      return `<section class="panel j-stack">
        <div class="j-row j-between"><h3>Ученики</h3>${action('Код приглашения', 'invite')}</div>
        ${members.length ? members.map(row => `<article class="j-entry">
          <div class="j-row j-between"><strong>${escape(row.student_name)}</strong>
            <span class="j-meta">${stateLabels[row.state]}</span></div>
          <div class="j-row">${row.state !== 'active' ? action('Подтвердить', 'approve', row.student_id) : ''}
            ${row.state !== 'rejected' ? action(row.state === 'pending' ? 'Отклонить' : 'Закрыть доступ',
              'reject', row.student_id, 'j-danger') : ''}</div></article>`).join('') :
          '<p class="j-copy">Учеников пока нет. Передай код приглашения своему классу.</p>'}
        </section>`;
    }

    function renderHomework(owner) {
      const personal = new Map(progress.map(row => [row.homework_id, row]));
      return `<section class="panel j-stack">
        <div class="j-row j-between"><h3>Домашние задания</h3>
          ${owner ? action('＋ Добавить задание', 'homework-edit') : ''}</div>
        ${homework.map(row => {
          const plan = personal.get(row.id);
          const state = plan?.done ? '<span class="j-done">✓ Выполнено</span>' :
            row.due < today() ? '<span class="j-late">Срок прошёл</span>' : '';
          return `<article class="j-entry"><div class="j-row j-between">
            <strong>${escape(row.title)}</strong>${state}</div>
            <div class="j-meta">${escape(row.subject)} · Сдать до ${escape(dateLabel(row.due))}</div>
            ${row.instructions ? `<p>${escape(row.instructions)}</p>` : ''}
            ${!owner && plan?.planned_for ? `<div class="j-meta">В плане на ${escape(dateLabel(plan.planned_for))}</div>` : ''}
            ${!owner && plan?.note ? `<p class="j-copy">${escape(plan.note)}</p>` : ''}
            <div class="j-row">${owner
              ? action('Изменить', 'homework-edit', row.id) + action('Удалить', 'homework-delete', row.id, 'j-danger')
              : action(plan?.done ? 'Вернуть в активные' : 'Отметить выполненным', 'done', row.id) +
                action(plan?.planned_for || plan?.note ? 'Изменить план' : 'Запланировать', 'plan', row.id)}</div></article>`;
        }).join('') || '<p class="j-copy">Домашних заданий пока нет.</p>'}
      </section>`;
    }

    function renderGrades(owner) {
      const students = members.filter(row => row.state === 'active');
      if (owner && !students.length) return '<section class="panel j-stack"><h3>Оценки класса</h3><p class="j-copy">Оценки можно выставлять после подтверждения учеников.</p></section>';
      const subjects = new Map();
      for (const grade of grades) {
        const key = grade.subject.toLocaleLowerCase('ru');
        if (!subjects.has(key)) subjects.set(key, { name: grade.subject, grades: [] });
        subjects.get(key).grades.push(grade);
      }
      const allowed = periodQuarters[period] || [period];
      const details = grades.filter(row => row.kind === 'current' ? allowed.includes(row.period) : row.period === period);
      const studentPicker = owner ? `<label>Ученик <select id="jStudent">${students.map(row =>
        option(row.student_id, row.student_name, studentId)).join('')}</select></label>` : '';
      const summary = [...subjects.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru')).map(subject => {
        const current = subject.grades.filter(row => row.kind === 'current' && allowed.includes(row.period));
        const mean = current.length ? number.format(current.reduce((sum, row) => sum + row.score, 0) / current.length) : '—';
        const finals = Object.keys(periods).map(key => subject.grades.find(row => row.kind === 'final' && row.period === key)?.score ?? '—');
        return `<tr><th scope="row">${escape(subject.name)}</th><td>${mean}</td>
          ${finals.map(score => `<td>${score}</td>`).join('')}</tr>`;
      }).join('');
      return `<section class="panel j-stack">
        <div class="j-row j-between"><h3>${owner ? 'Оценки класса' : 'Мои оценки'}</h3>
          ${owner && studentId ? action('＋ Добавить оценку', 'grade-edit') : ''}</div>
        <div class="j-row">${studentPicker}<label>Период для среднего балла
          <select id="jPeriod">${Object.entries(periods).map(([key, name]) => option(key, name, period)).join('')}</select></label></div>
        ${summary ? `<div class="j-table-wrap" role="region" aria-label="Средние и итоговые оценки" tabindex="0">
          <table><thead><tr><th scope="col">Предмет</th><th scope="col">Средний балл</th>
            ${Object.values(periods).map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead>
          <tbody>${summary}</tbody></table></div>
          <p class="j-copy">Средний балл считается по текущим оценкам. В остальных столбцах — итоговые оценки учителя.</p>`
          : '<p class="j-copy">Оценок пока нет.</p>'}
        ${details.length ? '<h4>Оценки за выбранный период</h4>' : ''}
        ${details.map(row => `<article class="j-entry"><div class="j-row j-between">
          <strong>${escape(row.subject)}</strong><span class="j-score">${row.score}</span></div>
          <div class="j-meta">${row.kind === 'final' ? 'Итоговая · ' : ''}${periods[row.period]} · ${escape(dateLabel(row.graded_on))}</div>
          ${row.note ? `<p>${escape(row.note)}</p>` : ''}
          ${owner ? `<div class="j-row">${action('Изменить', 'grade-edit', row.id)}
            ${action('Удалить', 'grade-delete', row.id, 'j-danger')}</div>` : ''}</article>`).join('')}
      </section>`;
    }

    async function refresh(preferredClass = classId, status = '') {
      if (!user || !client) return;
      const version = ++loadVersion;
      const actor = user.id;
      busy = true;
      feedback = status || 'Загружаем журнал…';
      render();
      try {
        const [role, listed, mine] = await Promise.all([
          read(client.rpc('journal_is_teacher')),
          rows(() => client.from('journal_classes').select('id,teacher_id,name,school_year').order('name').order('id')),
          rows(() => client.from('journal_members').select('class_id,state').eq('student_id', actor).order('class_id'))
        ]);
        if (version !== loadVersion) return;
        teacher = role;
        classes = listed;
        memberships = mine;
        const next = classes.find(row => row.id === preferredClass) || classes[0];
        if (classId !== next?.id) {
          studentId = '';
          panel = 'homework';
        }
        classId = next?.id || '';
        members = []; homework = []; progress = []; grades = [];
        if (next && (teaching() || myMembership(next.id)?.state === 'active')) {
          const owner = teaching();
          const [assignments, people, plans] = await Promise.all([
            rows(() => client.from('journal_homework').select('id,subject,title,instructions,due')
              .eq('class_id', next.id).order('due').order('id')),
            owner ? rows(() => client.from('journal_members').select('student_id,student_name,state')
              .eq('class_id', next.id).order('student_name').order('student_id')) : [],
            owner ? [] : rows(() => client.from('journal_progress').select('homework_id,done,planned_for,note')
              .eq('class_id', next.id).eq('student_id', actor).order('homework_id'))
          ]);
          if (version !== loadVersion) return;
          homework = assignments;
          members = people;
          progress = plans;
          const active = people.filter(row => row.state === 'active');
          studentId = owner ? (active.find(row => row.student_id === studentId) || active[0])?.student_id || '' : actor;
          if (studentId) {
            const student = studentId;
            const marks = await rows(() => client.from('journal_grades')
              .select('id,subject,score,kind,period,graded_on,note').eq('class_id', next.id).eq('student_id', student)
              .order('graded_on', { ascending: false }).order('id'));
            if (version !== loadVersion) return;
            grades = marks;
          }
        }
        feedback = status;
      } catch (error) {
        if (version === loadVersion) feedback = message(error);
      } finally {
        if (version === loadVersion) {
          busy = false;
          render();
        }
      }
    }

    function form(title, fields, submitLabel, submit) {
      const session = sessionVersion;
      dialog.innerHTML = `<form><h3 id="jDialogTitle">${title}</h3>${fields}
        <p class="j-error" role="alert"></p><div class="j-foot">
        <button class="j-action" type="button" data-j-close>Отмена</button>
        <button class="primary j-primary" type="submit">${submitLabel}</button></div></form>`;
      const element = dialog.querySelector('form');
      element.querySelector('[data-j-close]').onclick = () => dialog.close();
      element.onsubmit = async (event) => {
        event.preventDefault();
        const button = element.querySelector('[type="submit"]');
        const data = new FormData(element);
        button.disabled = true;
        element.querySelector('[role="alert"]').textContent = '';
        try {
          const { text, preferred = classId } = await submit(data);
          if (session !== sessionVersion) return;
          if (dialog.contains(element)) dialog.close();
          await refresh(preferred, text);
        } catch (error) {
          if (dialog.contains(element)) element.querySelector('[role="alert"]').textContent = message(error);
        } finally {
          button.disabled = false;
        }
      };
      if (!dialog.open) dialog.showModal();
    }

    const field = (label, name, attrs) => `<label>${label}<input name="${name}" ${attrs}></label>`;
    const area = (label, name, limit, value) =>
      `<label>${label}<textarea name="${name}" maxlength="${limit}">${escape(value)}</textarea></label>`;
    const value = (data, name) => String(data.get(name) ?? '').trim();
    function createClass() {
      const now = new Date();
      const year = now.getFullYear() - (now.getMonth() < 8 ? 1 : 0);
      form('Создать класс', field('Название класса', 'name', 'required maxlength="60" placeholder="Например, 9А"') +
        field('Год начала учебного года', 'year', `type="number" required min="2000" max="2100" value="${year}"`),
      'Создать', async (data) => ({
        preferred: await read(client.rpc('journal_create_class', {
          p_name: value(data, 'name'), p_year: Number(data.get('year'))
        })), text: 'Класс создан. Код приглашения находится в разделе «Ученики».'
      }));
    }
    function joinClass() {
      form('Вступить в класс', field('Код приглашения', 'code',
        'required maxlength="36" pattern="[a-fA-F0-9\\-]{36}" autocomplete="off" autocapitalize="off" spellcheck="false"') +
        field('Имя и фамилия', 'name', 'required minlength="2" maxlength="80" autocomplete="name"'),
      'Отправить заявку', async (data) => ({
        preferred: await read(client.rpc('journal_join', { p_code: value(data, 'code'), p_name: value(data, 'name') })),
        text: 'Запрос обработан. Статус доступа указан в журнале.'
      }));
    }

    function editHomework(id) {
      const target = classId;
      const row = homework.find(item => item.id === id);
      form(row ? 'Изменить задание' : 'Добавить домашнее задание',
        field('Предмет', 'subject', `required maxlength="60" value="${escape(row?.subject)}"`) +
        field('Задание', 'title', `required maxlength="120" value="${escape(row?.title)}"`) +
        field('Срок сдачи', 'due', `type="date" required value="${escape(row?.due || today())}"`) +
        area('Подробности', 'instructions', 1000, row?.instructions), row ? 'Сохранить' : 'Опубликовать', async (data) => {
          const payload = { subject: value(data, 'subject'), title: value(data, 'title'),
            due: value(data, 'due'), instructions: value(data, 'instructions') };
          const table = client.from('journal_homework');
          if (row) await changed(table.update(payload).eq('id', row.id).eq('class_id', target), 'id');
          else await read(table.insert({ ...payload, class_id: target }));
          return { preferred: target, text: row ? 'Задание обновлено.' : 'Задание опубликовано для класса.' };
        });
    }

    async function savePlan(target, id, plan) {
      await read(client.rpc('journal_save_progress', {
        p_class: target, p_homework: id, p_done: plan.done ?? null,
        p_planned: plan.planned_for || null, p_note: plan.note ?? null
      }));
    }
    function planHomework(id) {
      const target = classId;
      const plan = progress.find(row => row.homework_id === id);
      form('Мой план', field('Когда сделать', 'date',
        `type="date" value="${escape(plan?.planned_for)}"`) + area('Личная заметка', 'note', 500, plan?.note),
      'Сохранить', async (data) => {
        await savePlan(target, id, { planned_for: value(data, 'date'), note: value(data, 'note') });
        return { preferred: target, text: 'Личный план сохранён.' };
      });
    }

    function editGrade(id) {
      const target = classId;
      const student = studentId;
      const row = grades.find(item => item.id === id);
      const gradeKind = row?.kind || 'current';
      const available = (kind) => kind === 'current' ? quarters : Object.keys(periods);
      const opts = (kind, selected) => available(kind).map(key => option(key, periods[key], selected)).join('');
      const selectedPeriod = row?.period || (quarters.includes(period) ? period : period === 'h1' ? 'q1' : period === 'h2' ? 'q3' : 'q1');
      const subjects = [...new Set(grades.map(item => item.subject))];
      form(row ? 'Изменить оценку' : 'Добавить оценку',
        field('Предмет', 'subject', `required maxlength="60" list="jSubjects" value="${escape(row?.subject)}"`) +
        `<datalist id="jSubjects">${subjects.map(name => option(name, name)).join('')}</datalist>
        <label>Тип оценки <select name="kind">${option('current', 'Текущая', gradeKind)}
        ${option('final', 'Итоговая', gradeKind)}</select></label>
        <label>Период <select name="period">${opts(gradeKind, selectedPeriod)}</select></label>
        <label>Балл <select name="score">${[5, 4, 3, 2, 1].map(score => option(score, score, row?.score)).join('')}</select></label>` +
        field('Дата', 'date', `type="date" required value="${escape(row?.graded_on || today())}"`) +
        area('Комментарий', 'note', 250, row?.note), 'Сохранить', async (data) => {
          const payload = { subject: value(data, 'subject'), kind: value(data, 'kind'), period: value(data, 'period'),
            score: Number(data.get('score')), graded_on: value(data, 'date'), note: value(data, 'note') };
          const table = client.from('journal_grades');
          if (row) await changed(table.update(payload).eq('id', row.id).eq('class_id', target), 'id');
          else await read(table.insert({ ...payload, class_id: target, student_id: student }));
          return { preferred: target, text: 'Оценка сохранена.' };
        });
      const kind = dialog.querySelector('[name="kind"]');
      const input = dialog.querySelector('[name="period"]');
      kind.onchange = () => { input.innerHTML = opts(kind.value, input.value); };
    }

    async function showInvite(rotate = false) {
      const target = classId;
      const session = sessionVersion;
      const code = await read(client.rpc('journal_invite', { p_class: target, p_rotate: rotate }));
      if (session !== sessionVersion || target !== classId) return;
      dialog.innerHTML = `<div class="j-row"><h3 id="jDialogTitle">Код приглашения</h3></div>
        <p class="j-copy">Ученик вводит код и отправляет заявку. Заявки появятся в разделе «Ученики».</p>
        <p><code>${escape(code)}</code></p><p class="j-error" role="status"></p>
        <div class="j-foot">${action('Сменить код', 'rotate', '', 'j-danger')}
          ${action('Скопировать', 'copy')}${action('Готово', 'close')}</div>`;
      dialog.querySelector('[data-j-action="close"]').onclick = () => dialog.close();
      dialog.querySelector('[data-j-action="copy"]').onclick = async () => {
        try {
          await navigator.clipboard.writeText(code);
          const status = dialog.querySelector('[role="status"]');
          if (status) status.textContent = 'Код скопирован.';
        } catch {
          const status = dialog.querySelector('[role="status"]');
          if (status) status.textContent = 'Выдели код и скопируй его вручную.';
        }
      };
      dialog.querySelector('[data-j-action="rotate"]').onclick = (event) => {
        if (!confirm('Заменить код? По старому коду больше нельзя будет отправлять заявки.')) return;
        const button = event.currentTarget;
        button.disabled = true;
        showInvite(true).catch((error) => {
          const status = dialog.querySelector('[role="status"]');
          if (status) status.textContent = message(error);
        }).finally(() => { button.disabled = false; });
      };
      if (!dialog.open) dialog.showModal();
    }

    root.onchange = (event) => {
      if (event.target.id === 'jClass') refresh(event.target.value);
      if (event.target.id === 'jStudent') {
        studentId = event.target.value;
        refresh();
      }
      if (event.target.id === 'jPeriod') {
        period = event.target.value;
        render();
        root.querySelector('#jPeriod')?.focus();
      }
    };

    root.onclick = async (event) => {
      const button = event.target.closest('[data-j-action]');
      if (!button) return;
      const { jAction: name, id } = button.dataset;
      if (name === 'auth') return openAuth();
      if (name === 'refresh') return refresh();
      if (name === 'section') { panel = id; render(); root.querySelector(`[data-id="${id}"]`)?.focus(); return; }
      if (name === 'join') return joinClass();
      if (name === 'create') return createClass();
      if (name === 'homework-edit') return editHomework(id);
      if (name === 'grade-edit') return editGrade(id);
      if (name === 'plan') return planHomework(id);
      const target = classId;
      const session = sessionVersion;
      button.disabled = true;
      try {
        if (name === 'invite') return await showInvite();
        if (name === 'approve' || name === 'reject') {
          if (name === 'reject' && !confirm('Закрыть доступ ученика к этому классу?')) return;
          const state = name === 'approve' ? 'active' : 'rejected';
          await changed(client.from('journal_members').update({ state })
            .eq('class_id', target).eq('student_id', id), 'student_id');
        } else if (name === 'done') {
          const plan = progress.find(row => row.homework_id === id);
          await savePlan(target, id, { done: !plan?.done });
        } else if (name === 'homework-delete' || name === 'grade-delete') {
          const isHomework = name === 'homework-delete';
          if (!confirm(isHomework ? 'Удалить задание у всего класса?' : 'Удалить эту оценку?')) return;
          await changed(client.from(isHomework ? 'journal_homework' : 'journal_grades')
            .delete().eq('class_id', target).eq('id', id), 'id');
        }
        if (session === sessionVersion && target === classId) await refresh(target, 'Изменения сохранены.');
      } catch (error) {
        if (session === sessionVersion) { feedback = message(error); render(); }
      } finally {
        button.disabled = false;
      }
    };

    dialog.addEventListener('close', () => { if (!dialog.open) dialog.innerHTML = ''; });
    if (client) client.auth.onAuthStateChange((_event, session) => {
      setTimeout(() => {
        const next = session?.user || null;
        const first = !signedInKnown;
        signedInKnown = true;
        if (!first && next?.id === user?.id) return;
        sessionVersion++;
        loadVersion++;
        user = next;
        teacher = false;
        classes = []; memberships = []; members = []; homework = []; progress = []; grades = [];
        classId = ''; studentId = ''; panel = 'homework'; period = 'year'; feedback = ''; busy = false;
        if (dialog.open) dialog.close();
        if (user && !root.hidden) refresh();
        else render();
      }, 0);
    });
    render();
  };
})();
