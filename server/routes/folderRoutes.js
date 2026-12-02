const express = require('express');
const folderService = require('../services/folderService');
const fileService = require('../services/fileService');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res, next) => {
  try {
    const { parentId, trashed, all } = req.query;
    if (all === 'true') {
      return res.json({ folders: folderService.listAllActiveFolders(req.user.id) });
    }
    const folders = folderService.listFolders({
      userId: req.user.id,
      parentId: parentId || null,
      includeTrashed: trashed === 'true'
    });
    return res.json({ folders });
  } catch (err) {
    return next(err);
  }
});

router.post('/', (req, res, next) => {
  try {
    const { name, parentId } = req.body || {};
    const folder = folderService.createFolder({
      userId: req.user.id,
      name,
      parentId: parentId || null,
      ipAddress: req.ip
    });
    res.status(201).json({ folder });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/breadcrumbs', (req, res, next) => {
  try {
    const breadcrumbs = folderService.getBreadcrumbs(req.user.id, req.params.id);
    res.json({ breadcrumbs });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', (req, res, next) => {
  try {
    const { name, parentId } = req.body || {};
    let folder;
    if (name !== undefined) {
      folder = folderService.renameFolder(req.user.id, req.params.id, name, req.ip);
    }
    if (parentId !== undefined) {
      folder = folderService.moveFolder(req.user.id, req.params.id, parentId || null, req.ip);
    }
    if (!folder) {
      folder = folderService.formatFolder(
        folderService.assertFolderOwned(require('../db/connection').getDb(), req.user.id, req.params.id)
      );
    }
    res.json({ folder });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (req.query.permanent === 'true') {
      const result = await fileService.deleteFolderPermanently(req.user.id, req.params.id, req.ip);
      return res.json({ message: 'Folder permanently deleted.', ...result });
    }
    folderService.trashFolder(req.user.id, req.params.id, req.ip);
    return res.json({ message: 'Folder moved to recycle bin.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/restore', (req, res, next) => {
  try {
    const folder = folderService.restoreFolder(req.user.id, req.params.id, req.ip);
    res.json({ folder });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
