const express = require('express');
const path = require('node:path');
const fileService = require('../services/fileService');
const uploadSessionService = require('../services/uploadSessionService');
const { getStorageProvider } = require('../storage');
const { requireAuth } = require('../middleware/auth');
const { fileUploadMiddleware, chunkUploadMiddleware } = require('../middleware/upload');
const { FORCE_ATTACHMENT_EXTENSIONS } = require('../utils/fileValidation');
const { buildContentDisposition } = require('../utils/pathSecurity');
const { ValidationError } = require('../utils/errors');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res, next) => {
  try {
    const result = fileService.listFiles({
      userId: req.user.id,
      folderId: req.query.folderId || null,
      allFolders: req.query.allFolders === 'true',
      search: req.query.search || '',
      category: req.query.category || 'all',
      sortBy: req.query.sortBy || 'created_at',
      sortOrder: req.query.sortOrder || 'desc',
      trashed: req.query.trashed === 'true',
      page: req.query.page,
      limit: req.query.limit
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/duplicates', (req, res, next) => {
  try {
    const duplicates = fileService.findDuplicates(req.user.id);
    res.json({ duplicates });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/upload',
  fileUploadMiddleware.fields([
    { name: 'files', maxCount: 20 },
    { name: 'file', maxCount: 1 }
  ]),
  async (req, res, next) => {
    try {
      const uploadedFiles = [
        ...(req.files?.files || []),
        ...(req.files?.file || [])
      ];

      if (uploadedFiles.length === 0) {
        throw new ValidationError('No files were provided for upload.');
      }

      const folderId = req.body?.folderId || null;
      const results = [];
      for (const f of uploadedFiles) {
        const saved = await fileService.uploadFile({
          userId: req.user.id,
          folderId,
          originalName: f.originalname,
          mimeType: f.mimetype,
          buffer: f.buffer,
          ipAddress: req.ip
        });
        results.push(saved);
      }

      res.status(201).json({
        uploaded: results.map((r) => r.file),
        duplicates: results.filter((r) => r.duplicateDetected).map((r) => ({
          uploadedFileId: r.file.id,
          uploadedFileName: r.file.name,
          matches: r.duplicateDetected
        }))
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/uploads/init', (req, res, next) => {
  try {
    const { folderId, filename, mimeType, totalSize, chunkSize } = req.body || {};
    const session = uploadSessionService.initChunkedUpload({
      userId: req.user.id,
      folderId: folderId || null,
      filename,
      mimeType,
      totalSize,
      chunkSize
    });
    res.status(201).json(session);
  } catch (err) {
    next(err);
  }
});

router.put(
  '/uploads/:uploadId/chunks/:index',
  chunkUploadMiddleware.single('chunk'),
  async (req, res, next) => {
    try {
      const buffer = req.file ? req.file.buffer : (Buffer.isBuffer(req.body) ? req.body : null);
      const progress = await uploadSessionService.receiveChunk({
        userId: req.user.id,
        uploadId: req.params.uploadId,
        chunkIndex: req.params.index,
        buffer
      });
      res.json(progress);
    } catch (err) {
      next(err);
    }
  }
);

router.post('/uploads/:uploadId/complete', async (req, res, next) => {
  try {
    const result = await uploadSessionService.completeChunkedUpload({
      userId: req.user.id,
      uploadId: req.params.uploadId,
      ipAddress: req.ip
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.delete('/uploads/:uploadId', async (req, res, next) => {
  try {
    await uploadSessionService.abortChunkedUpload(req.user.id, req.params.uploadId);
    res.json({ message: 'Upload session aborted.' });
  } catch (err) {
    next(err);
  }
});

router.post('/trash/empty', async (req, res, next) => {
  try {
    const result = await fileService.emptyTrash(req.user.id, req.ip);
    res.json({ message: 'Recycle bin emptied.', ...result });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    const file = fileService.getFileOwned(req.user.id, req.params.id, { allowTrashed: true });
    res.json({ file: fileService.formatFile(file) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/download', async (req, res, next) => {
  try {
    const { file, version } = fileService.getVersionForDownload(
      req.user.id,
      req.params.id,
      req.query.version || null
    );
    const provider = getStorageProvider(version.storage_driver);
    const stream = await provider.getObjectStream(version.storage_key);

    const ext = path.extname(file.name).toLowerCase();
    const wantsInline = req.query.inline === 'true' && !FORCE_ATTACHMENT_EXTENSIONS.has(ext);
    const disposition = wantsInline ? 'inline' : 'attachment';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', version.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(version.size_bytes));
    res.setHeader('Content-Disposition', buildContentDisposition(disposition, file.name));
    res.setHeader('Cache-Control', 'private, no-store');

    stream.on('error', (err) => next(err));
    stream.pipe(res);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/versions', (req, res, next) => {
  try {
    const versions = fileService.listVersions(req.user.id, req.params.id);
    res.json({ versions });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/versions', fileUploadMiddleware.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      throw new ValidationError('No file provided for new version.');
    }
    const updated = await fileService.uploadNewVersion({
      userId: req.user.id,
      fileId: req.params.id,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      buffer: req.file.buffer,
      ipAddress: req.ip
    });
    res.status(201).json({ file: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/versions/:version/restore', (req, res, next) => {
  try {
    const restored = fileService.restoreVersion(
      req.user.id,
      req.params.id,
      req.params.version,
      req.ip
    );
    res.json({ file: restored });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', (req, res, next) => {
  try {
    const { name, folderId } = req.body || {};
    let file;
    if (name !== undefined) {
      file = fileService.renameFile(req.user.id, req.params.id, name, req.ip);
    }
    if (folderId !== undefined) {
      file = fileService.moveFile(req.user.id, req.params.id, folderId || null, req.ip);
    }
    if (!file) {
      file = fileService.formatFile(fileService.getFileOwned(req.user.id, req.params.id));
    }
    res.json({ file });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (req.query.permanent === 'true') {
      const result = await fileService.deleteFilePermanently(req.user.id, req.params.id, req.ip);
      return res.json({ message: 'File permanently deleted.', ...result });
    }
    fileService.trashFile(req.user.id, req.params.id, req.ip);
    return res.json({ message: 'File moved to recycle bin.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/restore', (req, res, next) => {
  try {
    const file = fileService.restoreFile(req.user.id, req.params.id, req.ip);
    res.json({ file });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
