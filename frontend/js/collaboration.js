
/* TeamSync 卡片、投票和评论：保留原功能，编辑改为卡片内直接编辑。 */

document.addEventListener('DOMContentLoaded', () => {

  const T = TeamSync;

  function getRoom() {
    if (!T.state.room) {
      alert('请先创建或加入房间。');
      return null;
    }

    return T.state.room;
  }

  function currentAuthor(room) {
    const member = room.members.find(
      item => item.id === T.state.client_id
    );

    return member ? member.name : '成员 C';
  }

  // 新建卡片
  function addCard() {
    const room = getRoom();
    const input = T.el('cardInput');
    const value = input.value.trim();

    if (!room || !value) return;

    if (value.length > 5000) {
      alert('卡片内容最多 5000 字。');
      return;
    }

    room.cards.push({
      id: T.id(),
      text: value,
      author: currentAuthor(room),
      votes: []
    });

    T.state.summary = null;

    input.value = '';

    T.emit();
  }

  T.el('submitCardBtn').onclick = addCard;

  T.el('addCardBtn').onclick = () => {
    T.el('cardInput').focus();
  };

  T.el('cardInput').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      addCard();
    }
  });

  // 发布评论
  T.el('submitCommentBtn').onclick = () => {
    const room = getRoom();
    const input = T.el('commentInput');
    const value = input.value.trim();

    if (!room || !value) return;

    if (value.length > 5000) {
      alert('评论最多 5000 字。');
      return;
    }

    room.comments.push({
      id: T.id(),
      text: value,
      author: currentAuthor(room)
    });

    T.state.summary = null;

    input.value = '';

    T.emit();
  };

  T.el('commentInput').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      T.el('submitCommentBtn').click();
    }
  });

  // 创建按钮
  function button(label, handler) {
    const node = T.text('button', label);

    node.type = 'button';
    node.className = 'btn btn-small';

    node.addEventListener('click', handler);

    return node;
  }

  // 渲染卡片和评论
  function render() {

    const room = T.state.room;
    const list = T.el('cardList');

    list.replaceChildren();

    if (
      !room ||
      !Array.isArray(room.cards) ||
      room.cards.length === 0
    ) {
      list.append(
        T.text('p', '暂无卡片，请发布讨论内容。')
      );

    } else {

      room.cards.forEach(card => {

        if (!Array.isArray(card.votes)) {
          card.votes = [];
        }

        const article = document.createElement('article');
        article.className = 'idea-card';

        const content = T.text('p', card.text);
        content.className = 'idea-card-content';

        const author = T.text(
          'span',
          '创建者：' + (card.author || '未知成员')
        );

        const voteCount = T.text(
          'span',
          `${card.votes.length} 票`
        );

        const footer = document.createElement('div');
        footer.className = 'card-footer';

        // 投票
        const voteButton = button(
          card.votes.includes(T.state.client_id)
            ? '取消投票'
            : '投票',

          () => {

            const index = card.votes.indexOf(
              T.state.client_id
            );

            if (index === -1) {
              card.votes.push(T.state.client_id);
            } else {
              card.votes.splice(index, 1);
            }

            T.state.summary = null;

            T.emit();
          }
        );

        // 编辑卡片
        const editButton = button('编辑', () => {

          const editor = document.createElement('textarea');

          editor.className = 'card-edit-input';
          editor.value = card.text;
          editor.maxLength = 5000;

          editor.rows = Math.max(
            3,
            Math.min(8, Math.ceil(card.text.length / 45))
          );

          editor.style.width = '100%';
          editor.style.boxSizing = 'border-box';
          editor.style.margin = '8px 0';

          editor.setAttribute(
            'aria-label',
            '编辑卡片内容'
          );

          // 保存
          const saveButton = button('保存', () => {

            const value = editor.value.trim();

            if (!value) {
              alert('卡片内容不能为空。');
              editor.focus();
              return;
            }

            if (value.length > 5000) {
              alert('卡片内容最多 5000 字。');
              return;
            }

            card.text = value;

            T.state.summary = null;

            T.emit();
          });

          // 取消
          const cancelButton = button('取消', render);

          content.replaceWith(editor);

          footer.replaceChildren(
            saveButton,
            cancelButton
          );

          editor.focus();

          editor.setSelectionRange(
            editor.value.length,
            editor.value.length
          );
        });

        // 删除卡片
        const deleteButton = button('删除', () => {

          if (!confirm('确认删除这张卡片？')) {
            return;
          }

          room.cards = room.cards.filter(
            item => item.id !== card.id
          );

          T.state.summary = null;

          T.emit();
        });

        footer.append(
          author,
          voteCount,
          voteButton,
          editButton,
          deleteButton
        );

        article.append(
          content,
          footer
        );

        list.append(article);
      });
    }

    // 评论区
    const comments = T.el('commentList');

    comments.replaceChildren();

    (room?.comments || []).forEach(comment => {

      comments.append(
        T.text(
          'p',
          `${comment.author || '成员'}：${comment.text}`
        )
      );

    });

    if (!room?.comments?.length) {
      comments.append(
        T.text('p', '暂无评论')
      );
    }
  }

  document.addEventListener(
    'teamsync:change',
    render
  );

  render();

});
