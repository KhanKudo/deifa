import * as vscode from 'vscode';
import { getBrowser, hasBrowser, openBrowserPreview, renderPDF } from './render';
import { basename } from 'path';

async function fsExists(uri: vscode.Uri): Promise<boolean> {
	return vscode.workspace.fs.stat(uri).then(() => true, () => false)
}

function getWorkspaceUri(): vscode.Uri | null {
	const workspaceUri = vscode.workspace.workspaceFolders?.[0]?.uri

	if (!workspaceUri) {
		vscode.window.showErrorMessage('Cannot start Documentation Environment Session because no workspace folder is currently open. Open a Folder and try again.')
		return null
	}
	else if (vscode.workspace.workspaceFolders!.length > 1) {
		vscode.window.showErrorMessage('Cannot start Documentation Environment Session because multiple workspace folders are currently open. Open only one folder and try again.')
		return null
	}
	else
		return workspaceUri
}

export function activate(context: vscode.ExtensionContext) {
	let setupRunning = false

	async function setupDirectory(): Promise<{ workspaceUri: null, settings: null, extensions: null } | { workspaceUri: vscode.Uri, settings: Record<string, any>, extensions: { recommendations?: string[], unwantedRecommendations?: string[] } }> {
		const workspaceUri = getWorkspaceUri()

		if (!workspaceUri)
			return { workspaceUri: null, settings: null, extensions: null }

		if (setupRunning)
			throw new Error('Deifa Setup is already running!')

		setupRunning = true

		try {
			const pbCache = vscode.Uri.joinPath(context.extensionUri, '.puppeteer-cache').fsPath

			if (!await hasBrowser(pbCache)) {
				const res = await vscode.window.withProgress({ title: 'Chrome', location: vscode.ProgressLocation.Notification, cancellable: false }, (progress, token) => {
					progress.report({ increment: 0 })
					let lastBytes = 0
					return getBrowser(pbCache, (downloadedBytes, totalBytes) => {
						if (downloadedBytes === totalBytes) {
							progress.report({
								increment: 100,
								message: "Installing"
							})
						}
						else {
							progress.report({
								increment: 100 * (downloadedBytes - lastBytes) / totalBytes,
								message: `Downloading (${Math.floor(downloadedBytes / totalBytes * 100)}%)...`
							})
							lastBytes = downloadedBytes
						}
					})
				})

				if (res === true)
					vscode.window.showInformationMessage('Successfully installed Chrome Browser!')
				else if (res === false) {
					vscode.window.showErrorMessage(`Could not install required Chrome Browser! (invalid error)`)
					return { workspaceUri: null, settings: null, extensions: null }
				}
				else {
					vscode.window.showErrorMessage(`Could not install required Chrome Browser! (${res})`)
					return { workspaceUri: null, settings: null, extensions: null }
				}
			}

			statusItem.show()

			const settingsUri = vscode.Uri.joinPath(workspaceUri, '.vscode/settings.json')
			const extensionsUri = vscode.Uri.joinPath(workspaceUri, '.vscode/extensions.json')
			const htmlSnippetsSrcUri = vscode.Uri.joinPath(context.extensionUri, 'template/custom-elements.code-snippets')
			const htmlSnippetsDstUri = vscode.Uri.joinPath(workspaceUri, '.vscode/custom-elements.code-snippets')
			const htmlDataSrcUri = vscode.Uri.joinPath(context.extensionUri, 'template/html.html-data.json')
			const htmlDataDstUri = vscode.Uri.joinPath(workspaceUri, '.vscode/html.html-data.json')

			const settings: any = {}

			const settingsExist = await fsExists(settingsUri)

			if (settingsExist)
				Object.assign(settings, await vscode.workspace.fs.readFile(settingsUri).then(buf => vscode.workspace.decode(buf).then(str => JSON.parse(str))))

			settings['cSpell.language'] ??= 'en,de-at,scientific-terms-us'
			settings['cSpell.words'] ??= ['deifa']
			settings['html.customData'] ??= ['.vscode/html.html-data.json']

			settings['liveServer.settings.port'] ??= 5500
			settings['liveServer.settings.showOnStatusbar'] ??= false
			settings['liveServer.settings.NoBrowser'] ??= true
			settings['liveServer.settings.ignoreFiles'] ??= [
				".vscode/**",
				"node_modules/**",
				"**/*.scss",
				"**/*.sass",
				"**/*.ts"
			]
			settings['liveServer.settings.donotVerifyTags'] ??= true
			settings['liveServer.settings.donotShowInfoMsg'] ??= true

			await vscode.workspace.fs.writeFile(settingsUri, await vscode.workspace.encode(JSON.stringify(settings, undefined, 4)))

			const exts: { recommendations?: string[], unwantedRecommendations?: string[] } = {
				"recommendations": [
					"streetsidesoftware.code-spell-checker",
					"streetsidesoftware.code-spell-checker-austrian-german",
					"streetsidesoftware.code-spell-checker-scientific-terms",
					"aaron-bond.better-comments",
					"christian-kohler.path-intellisense",
					"tomoki1207.pdf"
				]
			}

			const extsExists = await fsExists(extensionsUri)

			if (extsExists) {
				const { recommendations, unwantedRecommendations } = await vscode.workspace.fs.readFile(extensionsUri).then(buf => vscode.workspace.decode(buf).then(str => JSON.parse(str)))
				if (recommendations) {
					exts.recommendations ??= []
					for (const ext of recommendations)
						if (!exts.recommendations.includes(ext))
							exts.recommendations.push(ext)
				}
				if (unwantedRecommendations) {
					exts.unwantedRecommendations ??= []
					for (const ext of unwantedRecommendations)
						if (!exts.unwantedRecommendations.includes(ext))
							exts.unwantedRecommendations.push(ext)
				}
			}

			await vscode.workspace.fs.writeFile(extensionsUri, await vscode.workspace.encode(JSON.stringify(exts, undefined, 4)))

			if (!await fsExists(htmlDataDstUri))
				await vscode.workspace.fs.copy(htmlDataSrcUri, htmlDataDstUri)

			if (!await fsExists(htmlSnippetsDstUri))
				await vscode.workspace.fs.copy(htmlSnippetsSrcUri, htmlSnippetsDstUri)

			const srcUri = vscode.Uri.joinPath(context.extensionUri, 'root-folder')
			const dstUri = vscode.Uri.joinPath(workspaceUri, '.deifa')
			const deifaExists = await fsExists(dstUri)
			if (!deifaExists) {
				await vscode.workspace.fs.copy(srcUri, dstUri, { overwrite: false })

				const srcMainHtml = vscode.Uri.joinPath(context.extensionUri, 'template', 'main.html')
				const srcMainCss = vscode.Uri.joinPath(context.extensionUri, 'template', 'main.css')
				const dstMainHtml = vscode.Uri.joinPath(workspaceUri, 'main.html')
				const dstMainCss = vscode.Uri.joinPath(workspaceUri, 'main.css')
				if (!await fsExists(dstMainHtml) && !await fsExists(dstMainCss)) {
					await vscode.workspace.fs.copy(srcMainHtml, dstMainHtml)
					await vscode.workspace.fs.copy(srcMainCss, dstMainCss)
				}

				await new Promise(resolve => setTimeout(resolve, 3000))
			}

			return {
				workspaceUri,
				settings,
				extensions: exts
			}

		} finally {
			setupRunning = false
		}
	}

	const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1)

	let deifaExporting: boolean = false
	let deifaRunning: boolean

	function deifaStatus(running: boolean): void {
		if (running === deifaRunning)
			return

		deifaRunning = running

		if (running) {
			statusItem.command = 'extension.deifa.print-single'
			statusItem.name = 'Deifa PDF Export'
			statusItem.text = '$(file-pdf) Export PDF'
			statusItem.tooltip = 'Compiles the Document to a Digital PDF'
		}
		else {
			statusItem.command = 'extension.deifa.start'
			statusItem.name = 'Deifa Documentation Env'
			statusItem.text = '$(book) Start Deifa'
			statusItem.tooltip = 'Starts and opens the Deifa Documentation Environment'
		}
	}

	deifaStatus(false)

	if (getWorkspaceUri() !== null) {
		vscode.workspace.fs.stat(vscode.Uri.joinPath(getWorkspaceUri()!, '.deifa')).then(() => statusItem.show(), () => null)
	}

	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.start', async () => {
		if (deifaRunning)
			return

		const { workspaceUri, settings } = await setupDirectory()

		if (!workspaceUri)
			return

		vscode.commands.executeCommand('extension.liveServer.goOnline')

		const browser = await openBrowserPreview(`http://${settings['liveServer.settings.host'] ?? 'localhost'}:${settings['liveServer.settings.port']}/.deifa/index.html`)

		deifaStatus(true)

		browser.once('disconnected', () => {
			deifaStatus(false)
			vscode.commands.executeCommand('extension.liveServer.goOffline')
		})
	}))

	async function exportPDF(doubleSided: boolean, manualPrint: boolean): Promise<vscode.Uri | null> {
		if (deifaExporting) {
			vscode.window.showWarningMessage('Deifa is already exporting a PDF, parallel exports are not supported!')
			return null
		}

		const { workspaceUri } = await setupDirectory()

		if (!workspaceUri)
			return null

		deifaExporting = true

		if (!manualPrint) {
			return vscode.window.withProgress({
				title: `PDF Export (${doubleSided ? 'Book' : 'Digital'})`,
				cancellable: true,
				location: vscode.ProgressLocation.Notification
			}, (progress, token) => {
				let firstCall = true
				progress.report({ message: 'Starting Engine', increment: 0 })
				return new Promise(async resolve => {
					try {
						const res = await renderPDF(workspaceUri.fsPath, doubleSided, manualPrint, (did, cancel) => {
							if (firstCall) {
								firstCall = false
								token.onCancellationRequested(() => {
									progress.report({ message: 'Cancelling' })
									cancel().finally(() => { deifaStatus(false) })
								})
							}

							if (did === 'start') {
								progress.report({ message: 'Loading Document (1/3)', increment: 5 })
							}
							if (did === 'load') {
								progress.report({ message: 'Rendering Document (2/3)', increment: 25 })
							}
							else if (did === 'render') {
								progress.report({ message: 'Exporting Document (3/3)', increment: 35 })
							}
							else if (did === 'export') {
								progress.report({ message: 'Finished', increment: 35 })
							}
						})

						if (res === -1) {
							vscode.window.showInformationMessage(`PDF Export (${doubleSided ? 'Book' : 'Digital'}) was cancelled!`)
							resolve(null)
							return
						}
						else if ((typeof res === 'number' && res !== 0) || typeof res === 'object') {
							resolve(null)
							vscode.window.showErrorMessage(`PDF Export Failed! (${res})`)
						}
						else if (typeof res === 'string') {
							resolve(vscode.Uri.file(res))
							vscode.window.showInformationMessage(`Successfully exported ${doubleSided ? 'Book' : 'Digital'} PDF`)
						}
						else {
							resolve(null)
							vscode.window.showErrorMessage(`PDF Export Failed with an invalid error-code! (${res})`)
						}

					} catch (error) {
						vscode.window.showErrorMessage(String(error))
						resolve(null)
					}
				})
			}).then(x => { deifaExporting = false; return x }, y => { deifaExporting = false; return y })

		}
		else {
			return renderPDF(workspaceUri.fsPath, doubleSided, manualPrint)
				.then(
					() => { deifaExporting = false; return null },
					() => { deifaExporting = false; return null }
				)
		}
	}

	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.print-single', () => exportPDF(false, false)))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.print-double', () => exportPDF(true, false)))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.manual-single', () => exportPDF(false, true)))
	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.manual-double', () => exportPDF(true, true)))

	context.subscriptions.push(vscode.commands.registerCommand('extension.deifa.export-both-pdf', async () => {
		const single = await exportPDF(false, false)
		let tempSingle: vscode.Uri | null = null
		if (single) {
			tempSingle = vscode.Uri.joinPath(context.extensionUri, basename(single.fsPath))
			await vscode.workspace.fs.rename(single, tempSingle)
		}
		else
			return

		const double = await exportPDF(true, false)
		if (double) {
			await vscode.workspace.fs.rename(tempSingle, vscode.Uri.file(single.fsPath.slice(0, -4) + ' (Digital).pdf'))
			await vscode.workspace.fs.rename(double, vscode.Uri.file(double.fsPath.slice(0, -4) + ' (Book).pdf'))

			vscode.window.showInformationMessage(`Successfully exported PDF! (${basename(single.fsPath.slice(0, -4))})`)
		}
		else
			return
	}))
}

export function deactivate() {
	vscode.commands.executeCommand('extension.liveServer.goOffline')
}
